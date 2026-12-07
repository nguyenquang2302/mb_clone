# VCB live adapter (experimental, isolated)

This package supplies the imports required by src/banks/vcb/VCB.ts from the old NestJS payment-service. Its dependencies are installed separately; the MB package, lockfile, worker and webhook are unchanged. The existing VCB JSON worker is also unchanged.

From the repository root:

```sh
npm --prefix modules/vcb-live install
npm --prefix modules/vcb-live run typecheck
npm --prefix modules/vcb-live run build
```

This builds an experimental class only. There is no live entrypoint, no background scheduler, no webhook registration, no bank credentials, and no automatic bank access. Captcha handling and configuration must be injected by a caller; this package supplies neither. Login and bank history access have not been verified. Root tsconfig continues excluding VCB.ts so existing MB compilation is independent.
