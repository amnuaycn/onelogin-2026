const backend = process.env.BACKEND_ORIGIN || "http://127.0.0.1:4102";
export default { async rewrites() { return ["/api/:path*", "/auth/:path*", "/saml/:path*"].map(source => ({source, destination: `${backend}${source}`})); }, poweredByHeader: false };
