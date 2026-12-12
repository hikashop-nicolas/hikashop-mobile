# Vendored copy

This folder is a copy of the HikaShop POS signing module, `hikashop-pos-signing` version 1.0.0,
taken from commit `54b834c` of its own repository. Nothing that signs is edited here: `src/`,
`vectors/` and the built `dist/` are that commit as it is. Left out: the lockfile and the
`.gitignore`, and from `package.json` the scripts and dev dependencies, which build and test it in
its own repository. The app's `npm test` runs `src/vectors.test.ts` from this copy.

The module has no public remote yet, so the app cannot pin it as a git dependency the way
MOBILE_POS_PLAN.md (P10) intends. It is consumed as a local package instead
(`"hikashop-pos-signing": "file:packages/hikashop-pos-signing"` in the app's package.json).

Once the repository has a remote with tags, delete this folder and depend on
`git+<url>#v1.0.0` instead. Until then, a change to the module is made in its own repository,
tagged, and copied here whole, never edited in place.
