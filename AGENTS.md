## Santa Claws development

- Use npm. Run `npm run dev:convex` and `npm run dev` in separate terminals for local development. Convex runs anonymously on this machine.
- Read `node_modules/convex/docs/what-to-use-when.md` and the relevant guide for the installed Convex version before editing backend code. Regenerate `convex/_generated/` with `npm run dev:convex -- --once`.
- Keep `?view=flat` independent of WebGL. Keep audio, transcripts, and personal data out of Sentry and test artifacts.
