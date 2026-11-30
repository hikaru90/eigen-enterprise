// Website's endpoints under its page mount (/m/website/apps/suggest, …/[name]/deploy, deploy-progress,
// diagnose): a fetch (not text/html) reaches these, a page or form post reaches the page forwarder.
export { DELETE, GET, PATCH, POST, PUT } from '$lib/module-host/endpoint'
