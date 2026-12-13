package com.finsight.auth;

import java.time.Clock;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Namespace-isolated, bounded in-memory sliding-window rate limiter for auth IP, failed-login,
 * BankPilot Copilot, and forecast endpoints.
 */
@Service
public class RateLimitService {
    private static final long WINDOW_MILLIS = 60_000L;
    private static final long MIN_PURGE_INTERVAL_MILLIS = 5_000L;
    private static final int DEFAULT_MAX_BUCKETS = 10_000;
    private static final int MAX_EMAIL_LENGTH = 255;
    private static final Pattern EMAIL_PATTERN = Pattern.compile("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$");

    private final int authMaxRequestsPerMinute;
    private final int loginAccountMaxRequestsPerMinute;
    private final int copilotMaxRequestsPerMinute;
    private final int forecastMaxRequestsPerMinute;
    private final Clock clock;

    // Isolated stores prevent unauthenticated key floods from evicting authenticated or other namespace buckets.
    private final BucketStore authIpStore;
    private final BucketStore loginFailureStore;
    private final BucketStore copilotUserStore;
    private final BucketStore forecastUserStore;

    @Autowired
    public RateLimitService(
        @Value("${auth.rate-limit-per-minute:30}") int authMaxRequestsPerMinute,
        @Value("${auth.login-account-rate-limit-per-minute:10}") int loginAccountMaxRequestsPerMinute,
        @Value("${bankpilot.copilot.rate-limit-per-minute:20}") int copilotMaxRequestsPerMinute,
        @Value("${forecast.rate-limit-per-minute:30}") int forecastMaxRequestsPerMinute,
        @Value("${rate-limit.max-buckets:10000}") int maxBuckets
    ) {
        this(
            authMaxRequestsPerMinute,
            loginAccountMaxRequestsPerMinute,
            copilotMaxRequestsPerMinute,
            forecastMaxRequestsPerMinute,
            maxBuckets,
            Clock.systemUTC()
        );
    }

    public RateLimitService(int authMaxRequestsPerMinute, int copilotMaxRequestsPerMinute) {
        this(authMaxRequestsPerMinute, authMaxRequestsPerMinute, copilotMaxRequestsPerMinute, authMaxRequestsPerMinute,
            DEFAULT_MAX_BUCKETS, Clock.systemUTC());
    }

    RateLimitService(
        int authMaxRequestsPerMinute,
        int loginAccountMaxRequestsPerMinute,
        int copilotMaxRequestsPerMinute,
        int forecastMaxRequestsPerMinute,
        int maxBuckets,
        Clock clock
    ) {
        if (authMaxRequestsPerMinute <= 0 || loginAccountMaxRequestsPerMinute <= 0
            || copilotMaxRequestsPerMinute <= 0 || forecastMaxRequestsPerMinute <= 0 || maxBuckets <= 0) {
            throw new IllegalArgumentException("Rate limits and bucket bounds must be positive");
        }
        this.authMaxRequestsPerMinute = authMaxRequestsPerMinute;
        this.loginAccountMaxRequestsPerMinute = loginAccountMaxRequestsPerMinute;
        this.copilotMaxRequestsPerMinute = copilotMaxRequestsPerMinute;
        this.forecastMaxRequestsPerMinute = forecastMaxRequestsPerMinute;
        this.clock = clock;

        this.authIpStore = new BucketStore(maxBuckets, true);
        this.loginFailureStore = new BucketStore(maxBuckets, true);
        this.copilotUserStore = new BucketStore(maxBuckets, false);
        this.forecastUserStore = new BucketStore(maxBuckets, false);
    }

    public void checkAuthRateLimit(String clientKey) {
        String key = "auth:" + normalizeClientIp(clientKey);
        authIpStore.acquire(key, clock.millis(), authMaxRequestsPerMinute,
            "Too many authentication requests; try again later");
    }

    /**
     * Atomically reserves a failed-login slot scoped to (clientIp, normalizedEmail) before password
     * verification so concurrent failures cannot bypass the threshold. Returns the reservation
     * timestamp (or -1 if email syntax is invalid) so successful login can release the slot.
     */
    public long reserveLoginFailureSlot(String clientIp, String rawEmail) {
        String normalizedEmail = AuthRepository.normalizeEmail(rawEmail);
        if (!isValidEmailSyntax(normalizedEmail)) {
            return -1L;
        }
        String key = loginFailureKey(clientIp, normalizedEmail);
        return loginFailureStore.acquire(
            key,
            clock.millis(),
            loginAccountMaxRequestsPerMinute,
            "Too many authentication requests; try again later"
        );
    }

    /** Removes a previously reserved slot when password authentication succeeds. */
    public void releaseLoginFailureSlot(String clientIp, String rawEmail, long reservedTimestamp) {
        if (reservedTimestamp < 0) {
            return;
        }
        String normalizedEmail = AuthRepository.normalizeEmail(rawEmail);
        if (!isValidEmailSyntax(normalizedEmail)) {
            return;
        }
        String key = loginFailureKey(clientIp, normalizedEmail);
        loginFailureStore.release(key, reservedTimestamp);
    }

    public void checkCopilotRateLimit(long userId) {
        copilotUserStore.acquire(
            "copilot:" + userId,
            clock.millis(),
            copilotMaxRequestsPerMinute,
            "BankPilot copilot rate limit exceeded; try again in a minute"
        );
    }

    public void checkForecastRateLimit(long userId) {
        forecastUserStore.acquire(
            "forecast:" + userId,
            clock.millis(),
            forecastMaxRequestsPerMinute,
            "Forecast rate limit exceeded; try again in a minute"
        );
    }

    @Scheduled(fixedDelayString = "${rate-limit.cleanup-interval-ms:300000}")
    public int purgeExpiredBuckets() {
        long now = clock.millis();
        return authIpStore.purgeExpired(now)
            + loginFailureStore.purgeExpired(now)
            + copilotUserStore.purgeExpired(now)
            + forecastUserStore.purgeExpired(now);
    }

    int authIpBucketCount() {
        return authIpStore.size();
    }

    int loginFailureBucketCount() {
        return loginFailureStore.size();
    }

    int copilotBucketCount() {
        return copilotUserStore.size();
    }

    int forecastBucketCount() {
        return forecastUserStore.size();
    }

    int bucketCount() {
        return authIpStore.size() + loginFailureStore.size() + copilotUserStore.size() + forecastUserStore.size();
    }

    public void reset() {
        authIpStore.clear();
        loginFailureStore.clear();
        copilotUserStore.clear();
        forecastUserStore.clear();
    }

    private static boolean isValidEmailSyntax(String normalizedEmail) {
        return !normalizedEmail.isEmpty()
            && normalizedEmail.length() <= MAX_EMAIL_LENGTH
            && EMAIL_PATTERN.matcher(normalizedEmail).matches();
    }

    private static String normalizeClientIp(String clientIp) {
        return (clientIp == null || clientIp.isBlank()) ? "unknown" : clientIp.trim();
    }

    private static String loginFailureKey(String clientIp, String normalizedEmail) {
        return "login-fail:" + normalizeClientIp(clientIp) + "|" + normalizedEmail;
    }

    private static final class BucketStore {
        private final int maxBuckets;
        private final boolean failClosedOnCapacity;
        private final ConcurrentHashMap<String, Bucket> map = new ConcurrentHashMap<>();
        private final Object capacityLock = new Object();
        private volatile long lastPurgeMillis;

        private BucketStore(int maxBuckets, boolean failClosedOnCapacity) {
            this.maxBuckets = maxBuckets;
            this.failClosedOnCapacity = failClosedOnCapacity;
        }

        private long acquire(String key, long now, int maxRequests, String message) {
            long cutoff = now - WINDOW_MILLIS;

            if (map.containsKey(key)) {
                boolean[] applied = { false };
                map.computeIfPresent(key, (ignored, bucket) -> {
                    recordAttemptOrThrow(bucket, now, cutoff, maxRequests, message);
                    applied[0] = true;
                    return bucket;
                });
                if (applied[0]) {
                    return now;
                }
            }

            synchronized (capacityLock) {
                if (!map.containsKey(key) && map.size() >= maxBuckets) {
                    if (now - lastPurgeMillis >= MIN_PURGE_INTERVAL_MILLIS) {
                        purgeExpired(now);
                        lastPurgeMillis = now;
                    }
                    if (map.size() >= maxBuckets) {
                        if (failClosedOnCapacity) {
                            throw new AuthException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED", message);
                        }
                        while (map.size() >= maxBuckets && evictOldestBucket()) {
                            // Evict oldest authenticated buckets only until below hard ceiling.
                        }
                    }
                }
                map.compute(key, (ignored, existing) -> {
                    Bucket bucket = existing == null ? new Bucket(now) : existing;
                    recordAttemptOrThrow(bucket, now, cutoff, maxRequests, message);
                    return bucket;
                });
            }
            return now;
        }

        private void release(String key, long timestamp) {
            map.computeIfPresent(key, (ignored, bucket) -> {
                bucket.timestamps.remove(timestamp);
                return bucket.timestamps.isEmpty() ? null : bucket;
            });
        }

        private int purgeExpired(long now) {
            long cutoff = now - WINDOW_MILLIS;
            int removed = 0;
            for (String key : map.keySet()) {
                boolean[] didRemove = { false };
                map.computeIfPresent(key, (ignored, bucket) -> {
                    pruneExpired(bucket, cutoff);
                    if (bucket.timestamps.isEmpty()) {
                        didRemove[0] = true;
                        return null;
                    }
                    return bucket;
                });
                if (didRemove[0]) {
                    removed++;
                }
            }
            return removed;
        }

        private int size() {
            return map.size();
        }

        private void clear() {
            synchronized (capacityLock) {
                map.clear();
                lastPurgeMillis = 0L;
            }
        }

        private boolean evictOldestBucket() {
            String oldestKey = null;
            Bucket oldestBucket = null;
            long oldestTimestamp = Long.MAX_VALUE;
            for (Map.Entry<String, Bucket> entry : map.entrySet()) {
                long lastSeen = entry.getValue().lastSeenMillis;
                if (lastSeen < oldestTimestamp) {
                    oldestTimestamp = lastSeen;
                    oldestKey = entry.getKey();
                    oldestBucket = entry.getValue();
                }
            }
            return oldestKey != null && map.remove(oldestKey, oldestBucket);
        }

        private static void recordAttemptOrThrow(
            Bucket bucket,
            long now,
            long cutoff,
            int maxRequests,
            String message
        ) {
            pruneExpired(bucket, cutoff);
            if (bucket.timestamps.size() >= maxRequests) {
                throw new AuthException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED", message);
            }
            bucket.timestamps.addLast(now);
            bucket.lastSeenMillis = now;
        }

        private static void pruneExpired(Bucket bucket, long cutoff) {
            while (!bucket.timestamps.isEmpty() && bucket.timestamps.peekFirst() <= cutoff) {
                bucket.timestamps.pollFirst();
            }
        }
    }

    private static final class Bucket {
        private final Deque<Long> timestamps = new ArrayDeque<>();
        private volatile long lastSeenMillis;

        private Bucket(long now) {
            this.lastSeenMillis = now;
        }
    }
}
