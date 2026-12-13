package com.finsight.auth;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class RateLimitServiceTests {
    @Test
    void evictsExpiredBucketsWithoutLeavingDeadEntries() {
        MutableClock clock = new MutableClock(1_700_000_000_000L);
        RateLimitService limiter = new RateLimitService(2, 2, 2, 2, 100, clock);

        limiter.checkAuthRateLimit("10.0.0.1");
        limiter.checkAuthRateLimit("10.0.0.2");
        assertEquals(2, limiter.authIpBucketCount());

        clock.advanceMillis(60_001L);
        int removed = limiter.purgeExpiredBuckets();
        assertEquals(2, removed);
        assertEquals(0, limiter.bucketCount());

        limiter.checkAuthRateLimit("10.0.0.1");
        limiter.checkAuthRateLimit("10.0.0.1");
        assertThrows(AuthException.class, () -> limiter.checkAuthRateLimit("10.0.0.1"));
    }

    @Test
    void fillingLoginNamespaceCannotEvictAuthIpCopilotOrForecastLimits() {
        MutableClock clock = new MutableClock(1_700_000_000_000L);
        int maxBuckets = 5;
        RateLimitService limiter = new RateLimitService(2, 2, 2, 2, maxBuckets, clock);

        // Saturate active buckets across all other namespaces first.
        limiter.checkAuthRateLimit("198.51.100.1");
        limiter.checkAuthRateLimit("198.51.100.1");
        limiter.checkCopilotRateLimit(101L);
        limiter.checkCopilotRateLimit(101L);
        limiter.checkForecastRateLimit(202L);
        limiter.checkForecastRateLimit(202L);
        limiter.reserveLoginFailureSlot("198.51.100.9", "victim@example.com");
        limiter.reserveLoginFailureSlot("198.51.100.9", "victim@example.com");

        // Fill remaining login-failure capacity with unique emails and verify overflow fails closed (429).
        for (int i = 0; i < maxBuckets - 1; i++) {
            clock.advanceMillis(10);
            limiter.reserveLoginFailureSlot("203.0.113." + i, "flood-" + i + "@attacker.test");
        }
        assertEquals(maxBuckets, limiter.loginFailureBucketCount());

        AuthException overflow = assertThrows(
            AuthException.class,
            () -> limiter.reserveLoginFailureSlot("203.0.113.99", "overflow@attacker.test")
        );
        assertEquals(HttpStatus.TOO_MANY_REQUESTS, overflow.status());
        assertEquals(maxBuckets, limiter.loginFailureBucketCount());

        // Existing IP auth, victim failure, Copilot, and forecast limits must still be active and enforced!
        assertThrows(AuthException.class, () -> limiter.checkAuthRateLimit("198.51.100.1"));
        assertThrows(AuthException.class, () -> limiter.reserveLoginFailureSlot("198.51.100.9", "victim@example.com"));
        assertThrows(AuthException.class, () -> limiter.checkCopilotRateLimit(101L));
        assertThrows(AuthException.class, () -> limiter.checkForecastRateLimit(202L));

        // After window expires, fail-closed store recovers naturally.
        clock.advanceMillis(60_001L);
        limiter.reserveLoginFailureSlot("203.0.113.99", "recovered@attacker.test");
        assertTrue(limiter.loginFailureBucketCount() <= maxBuckets);
    }

    @Test
    void malformedEmailsDoNotAllocateLoginBucketsAndReleaseResetsValidLogins() {
        MutableClock clock = new MutableClock(1_700_000_000_000L);
        RateLimitService limiter = new RateLimitService(30, 2, 20, 30, 100, clock);

        for (String badEmail : List.of("", "   ", "not-an-email", "missing@domain", "a".repeat(250) + "@x.com")) {
            assertEquals(-1L, limiter.reserveLoginFailureSlot("192.0.2.1", badEmail));
        }
        assertEquals(0, limiter.loginFailureBucketCount());

        // Releasing a reserved slot on successful login leaves zero failure entries recorded.
        long slot1 = limiter.reserveLoginFailureSlot("192.0.2.1", "  User@Example.COM ");
        limiter.releaseLoginFailureSlot("192.0.2.1", "user@example.com", slot1);
        long slot2 = limiter.reserveLoginFailureSlot("192.0.2.1", "user@example.com");
        limiter.releaseLoginFailureSlot("192.0.2.1", "USER@example.com", slot2);
        assertEquals(0, limiter.loginFailureBucketCount());

        // Attacker failing from 192.0.2.99 blocks attacker IP+email, never blocks victim from 198.51.100.20.
        limiter.reserveLoginFailureSlot("192.0.2.99", "user@example.com");
        limiter.reserveLoginFailureSlot("192.0.2.99", "user@example.com");
        assertThrows(AuthException.class, () -> limiter.reserveLoginFailureSlot("192.0.2.99", "user@example.com"));

        long victimSlot = limiter.reserveLoginFailureSlot("198.51.100.20", "user@example.com");
        limiter.releaseLoginFailureSlot("198.51.100.20", "user@example.com", victimSlot);
    }

    @Test
    void concurrentRequestsEnforceThresholdAndHardBucketCap() throws Exception {
        MutableClock clock = new MutableClock(1_700_000_000_000L);
        int maxRequests = 5;
        int maxBuckets = 10;
        int totalThreads = 24;
        RateLimitService limiter = new RateLimitService(maxRequests, maxRequests, maxRequests, maxRequests, maxBuckets, clock);

        ExecutorService pool = Executors.newFixedThreadPool(totalThreads);
        CountDownLatch ready = new CountDownLatch(totalThreads);
        CountDownLatch start = new CountDownLatch(1);
        List<Callable<Boolean>> sameKeyTasks = new ArrayList<>();
        for (int i = 0; i < totalThreads; i++) {
            sameKeyTasks.add(() -> {
                ready.countDown();
                start.await(5, TimeUnit.SECONDS);
                try {
                    limiter.reserveLoginFailureSlot("10.1.1.1", "concurrent@test.local");
                    return true;
                } catch (AuthException ex) {
                    assertEquals(HttpStatus.TOO_MANY_REQUESTS, ex.status());
                    return false;
                }
            });
        }

        try {
            List<Future<Boolean>> futures = new ArrayList<>(totalThreads);
            for (Callable<Boolean> task : sameKeyTasks) {
                futures.add(pool.submit(task));
            }
            assertTrue(ready.await(5, TimeUnit.SECONDS));
            start.countDown();

            int allowed = 0;
            for (Future<Boolean> future : futures) {
                if (future.get(5, TimeUnit.SECONDS)) {
                    allowed++;
                }
            }
            assertEquals(maxRequests, allowed);

            // Concurrent distinct keys respect hard bucket ceiling.
            CountDownLatch capReady = new CountDownLatch(totalThreads);
            CountDownLatch capStart = new CountDownLatch(1);
            List<Callable<Void>> uniqueKeyTasks = new ArrayList<>();
            for (int i = 0; i < totalThreads; i++) {
                final int idx = i;
                uniqueKeyTasks.add(() -> {
                    capReady.countDown();
                    capStart.await(5, TimeUnit.SECONDS);
                    try {
                        limiter.checkAuthRateLimit("198.51.100." + idx);
                    } catch (AuthException ignored) {
                        // Overflow expected to fail closed once capacity reached.
                    }
                    return null;
                });
            }
            List<Future<Void>> capFutures = new ArrayList<>(totalThreads);
            for (Callable<Void> task : uniqueKeyTasks) {
                capFutures.add(pool.submit(task));
            }
            assertTrue(capReady.await(5, TimeUnit.SECONDS));
            capStart.countDown();
            for (Future<Void> future : capFutures) {
                future.get(5, TimeUnit.SECONDS);
            }
            assertTrue(limiter.authIpBucketCount() <= maxBuckets);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void enforcesForecastPerUserRateLimit() {
        MutableClock clock = new MutableClock(1_700_000_000_000L);
        RateLimitService limiter = new RateLimitService(30, 10, 20, 2, 100, clock);

        limiter.checkForecastRateLimit(7L);
        limiter.checkForecastRateLimit(7L);
        AuthException ex = assertThrows(AuthException.class, () -> limiter.checkForecastRateLimit(7L));
        assertEquals(HttpStatus.TOO_MANY_REQUESTS, ex.status());

        limiter.checkForecastRateLimit(8L);
    }

    private static final class MutableClock extends Clock {
        private final AtomicLong millis;

        private MutableClock(long initialMillis) {
            this.millis = new AtomicLong(initialMillis);
        }

        private void advanceMillis(long delta) {
            millis.addAndGet(delta);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return Instant.ofEpochMilli(millis.get());
        }
    }
}
