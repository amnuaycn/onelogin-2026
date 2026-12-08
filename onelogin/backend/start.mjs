process.env.POC_PROVIDER = "onelogin";
process.env.PORT ||= "4102";
process.env.APP_ORIGIN ||= "http://localhost:3102";
process.env.OIDC_CLIENT_AUTH = "confidential";
await import("../../shared/backend/dist/src/server.js");
