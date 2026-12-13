package com.finsight.auth;

import com.finsight.api.ApiError;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.ObjectMapper;

/**
 * Enforces a hard HTTP JSON request-body byte cap before deserialization on all /api/** write
 * endpoints without pre-buffering or consuming the request stream.
 */
@Component
public class RequestBodySizeLimitFilter extends OncePerRequestFilter {
    private static final Set<String> WRITE_METHODS = Set.of("POST", "PUT", "PATCH");

    private final long maxJsonBodyBytes;
    private final ObjectMapper objectMapper;

    public RequestBodySizeLimitFilter(
        @Value("${app.security.max-json-body-bytes:65536}") long maxJsonBodyBytes,
        ObjectMapper objectMapper
    ) {
        if (maxJsonBodyBytes <= 0) {
            throw new IllegalArgumentException("app.security.max-json-body-bytes must be positive");
        }
        this.maxJsonBodyBytes = maxJsonBodyBytes;
        this.objectMapper = objectMapper;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String method = request.getMethod();
        if (method == null || !WRITE_METHODS.contains(method.toUpperCase(Locale.ROOT))) {
            return true;
        }
        String path = request.getRequestURI();
        if (path == null || !path.startsWith("/api/")) {
            return true;
        }
        // Only exempt explicit non-JSON multipart uploads if introduced in future phases.
        String contentType = request.getContentType();
        return contentType != null && contentType.toLowerCase(Locale.ROOT).startsWith("multipart/");
    }

    @Override
    protected void doFilterInternal(
        HttpServletRequest request,
        HttpServletResponse response,
        FilterChain filterChain
    ) throws ServletException, IOException {
        long contentLength = request.getContentLengthLong();
        if (contentLength > maxJsonBodyBytes) {
            writeTooLargeError(response, request.getRequestURI());
            return;
        }

        HttpServletRequest wrapped = new BoundedBodyHttpServletRequest(request, maxJsonBodyBytes);
        try {
            filterChain.doFilter(wrapped, response);
        } catch (Throwable ex) {
            if (containsPayloadTooLarge(ex)) {
                if (!response.isCommitted()) {
                    writeTooLargeError(response, request.getRequestURI());
                }
                return;
            }
            if (ex instanceof ServletException se) {
                throw se;
            }
            if (ex instanceof IOException ioe) {
                throw ioe;
            }
            if (ex instanceof RuntimeException re) {
                throw re;
            }
            throw new ServletException(ex);
        }
    }

    public static boolean containsPayloadTooLarge(Throwable ex) {
        Throwable cursor = ex;
        int depth = 0;
        while (cursor != null && depth < 16) {
            if (cursor instanceof PayloadTooLargeException) {
                return true;
            }
            cursor = cursor.getCause();
            depth++;
        }
        return false;
    }

    private void writeTooLargeError(HttpServletResponse response, String path) throws IOException {
        int status = HttpStatus.valueOf(413).value();
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        objectMapper.writeValue(
            response.getWriter(),
            new ApiError(status, "PAYLOAD_TOO_LARGE", "Request body exceeds maximum allowed size", path)
        );
    }

    private static final class BoundedBodyHttpServletRequest extends HttpServletRequestWrapper {
        private final long maxBytes;
        private ServletInputStream boundedStream;
        private BufferedReader reader;

        private BoundedBodyHttpServletRequest(HttpServletRequest request, long maxBytes) {
            super(request);
            this.maxBytes = maxBytes;
        }

        @Override
        public ServletInputStream getInputStream() throws IOException {
            if (boundedStream == null) {
                boundedStream = new BoundedServletInputStream(super.getInputStream(), maxBytes);
            }
            return boundedStream;
        }

        @Override
        public BufferedReader getReader() throws IOException {
            if (reader == null) {
                String encoding = getCharacterEncoding();
                Charset charset = (encoding == null || encoding.isBlank())
                    ? StandardCharsets.UTF_8
                    : Charset.forName(encoding);
                reader = new BufferedReader(new InputStreamReader(getInputStream(), charset));
            }
            return reader;
        }
    }

    private static final class BoundedServletInputStream extends ServletInputStream {
        private final ServletInputStream delegate;
        private final long maxBytes;
        private long bytesRead;

        private BoundedServletInputStream(ServletInputStream delegate, long maxBytes) {
            this.delegate = delegate;
            this.maxBytes = maxBytes;
        }

        @Override
        public int read() throws IOException {
            int value = delegate.read();
            if (value >= 0) {
                incrementAndCheck(1);
            }
            return value;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            int count = delegate.read(b, off, len);
            if (count > 0) {
                incrementAndCheck(count);
            }
            return count;
        }

        @Override
        public long skip(long n) throws IOException {
            long skipped = delegate.skip(n);
            if (skipped > 0) {
                incrementAndCheck(skipped);
            }
            return skipped;
        }

        private void incrementAndCheck(long delta) {
            bytesRead += delta;
            if (bytesRead > maxBytes) {
                throw new PayloadTooLargeException(
                    "Request body exceeds maximum allowed size of " + maxBytes + " bytes"
                );
            }
        }

        @Override
        public boolean isFinished() {
            return delegate.isFinished();
        }

        @Override
        public boolean isReady() {
            return delegate.isReady();
        }

        @Override
        public void setReadListener(ReadListener readListener) {
            delegate.setReadListener(readListener);
        }
    }
}
