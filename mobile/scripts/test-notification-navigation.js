const assert = require('assert');
const {
  latestImportedReview,
  notificationIdentifier,
  notificationRouteIntent,
} = require('../services/notificationNavigation');

function response(data, identifier = 'notification-1') {
  return {
    notification: {
      request: {
        identifier,
        content: { data },
      },
    },
  };
}

assert.deepStrictEqual(
  notificationRouteIntent(response({ type: 'review_queue', route: '/review-queue' })),
  {
    kind: 'review_queue',
    route: {
      pathname: '/review-queue',
      params: { from_push: '1', open: 'latest', notification_id: 'notification-1' },
    },
  }
);
assert.deepStrictEqual(
  notificationRouteIntent(response({ type: 'recurring', route: '/watching-plans' })),
  { kind: 'route', route: '/watching-plans' }
);
assert.strictEqual(notificationIdentifier(response({}, 'push-123')), 'push-123');
assert.strictEqual(notificationRouteIntent(response({ type: 'unknown' })), null);

const latest = latestImportedReview([
  { id: 'older', email_imported_at: '2026-12-19T10:00:00.000Z' },
  { id: 'newest', email_imported_at: '2026-12-20T11:00:00.000Z' },
  { id: 'middle', created_at: '2026-12-20T10:00:00.000Z' },
]);
assert.strictEqual(latest.id, 'newest');
assert.strictEqual(latestImportedReview([]), null);

console.log('[notification-navigation] tests passed');
