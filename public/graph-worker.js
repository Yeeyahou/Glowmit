import { buildGraph } from './graph.js';

self.addEventListener('message', event => {
  try {
    self.postMessage({ graph: buildGraph(event.data) });
  } catch {
    self.postMessage({ error: 'Could not build the commit graph.' });
  }
});
