// @ts-check
// Q33 probe plugin. Runs after the bootstrap plugin. In
// transformServerOptions it tries to move the Switchboard to Q33_TRY_PORT,
// through the returned options and through ctx.config; in onHttpMounting it
// reports the port the server bound and the admin lists the auth services
// hold.
/** @type {any} */
const plugin = {
  name: "q33-observe",
  appliesTo: "switchboard",
  enforce: "post",
  hooks: {
    /** @param {any} options @param {any} ctx */
    transformServerOptions: (options, ctx) => {
      const port = Number(process.env.Q33_TRY_PORT);
      if (!port) {
        return options;
      }
      ctx.config.server.port = port;
      return { ...options, port };
    },
    /** @param {any} ctx */
    onHttpMounting: (ctx) => {
      const auth = ctx.api.authService?.config.admins;
      const authorization = ctx.api.authorizationService?.config.admins;
      console.log(
        `Q33-OBSERVE ${JSON.stringify({
          serverPort: ctx.serverPort,
          authServiceAdmins: auth,
          authorizationAdmins: authorization,
          sameAdminArray: auth === authorization,
          attachmentServiceUrl: ctx.options.attachmentServiceUrl,
          signingSecretSet:
            typeof ctx.config.attachments.urlSigningSecret === "string",
        })}`,
      );
    },
  },
};
export default plugin;
