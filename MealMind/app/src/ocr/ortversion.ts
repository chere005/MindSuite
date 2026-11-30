/**
 * The folder the web build serves onnxruntime-web from, named by its version
 * so the immutable cache rule (tools/web.htaccess) can never pin an old
 * runtime under a new app. tools/stage-ort-web.mjs writes that folder and
 * refuses to run when this name and the installed package disagree.
 */
export const ORT_WEB_DIR = 'ort-1.30.0';
