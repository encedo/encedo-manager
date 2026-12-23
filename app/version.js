// The one place the Manager's version is written. It shows in the masthead
// of every screen and is what a bug report quotes; the module reports its own.
export const VERSION = '2.0.18';
export const PRODUCT = 'Encedo HEM Manager';
// The short git hash the build came from (`+` when the tree had changes): build.mjs
// and the playground's image write it over the marker; a checkout served as is shows
// none. The marker is stripped at run time, so a bundler cannot fold it away.
export const COMMIT = '@@COMMIT@@'.replace(/^@@COMMIT@@$/, '');
/** The version as the masthead shows it: 2.0.7 (1a2b3c4). */
export const versionLabel = () => (COMMIT ? `${VERSION} (${COMMIT})` : VERSION);
