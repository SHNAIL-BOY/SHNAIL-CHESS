// Runs the computer player off the main thread so the UI never freezes.
importScripts('/engine.js');

self.onmessage = function (e) {
  const { id, state, depth } = e.data;
  let move = null;
  try { move = self.Chess.bestMove(state, depth); } catch (err) { move = null; }
  self.postMessage({ id, move });
};
