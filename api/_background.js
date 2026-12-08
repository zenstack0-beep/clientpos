'use strict';

let waitUntil;
try {
  ({ waitUntil } = require('@vercel/functions'));
} catch (_) {
  // Local environments without the Vercel helpers run this work inline.
}

function runAfterResponse(task) {
  const promise = Promise.resolve().then(task);
  if (typeof waitUntil === 'function') {
    try {
      waitUntil(promise);
      return { deferred: true, promise };
    } catch (_) {
      // Outside a Vercel request context, the caller can await the same promise.
    }
  }
  return { deferred: false, promise };
}

module.exports = { runAfterResponse };
