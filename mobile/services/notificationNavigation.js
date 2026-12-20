function firstValue(value, fallback = null) {
  if (Array.isArray(value)) return value[0] ?? fallback;
  return value ?? fallback;
}

function notificationContent(response = {}) {
  return response?.notification?.request?.content || {};
}

function notificationData(response = {}) {
  const data = notificationContent(response).data;
  return data && typeof data === 'object' ? data : {};
}

function notificationIdentifier(response = {}) {
  return `${response?.notification?.request?.identifier || ''}`.trim() || null;
}

function notificationRouteIntent(response = {}) {
  const data = notificationData(response);
  const type = `${firstValue(data.type, '')}`;

  if (type === 'review_queue' || type === 'gmail_import') {
    const identifier = notificationIdentifier(response);
    return {
      kind: 'review_queue',
      route: {
        pathname: '/review-queue',
        params: {
          from_push: '1',
          open: 'latest',
          ...(identifier ? { notification_id: identifier } : {}),
        },
      },
    };
  }

  const route = firstValue(data.route);
  if (route) return { kind: 'route', route };
  if (type === 'recurring') return { kind: 'route', route: '/watching-plans' };
  return null;
}

function timestamp(value) {
  const parsed = value ? new Date(value).getTime() : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

function latestImportedReview(expenses = []) {
  return [...(Array.isArray(expenses) ? expenses : [])]
    .filter((expense) => expense?.id)
    .sort((left, right) => {
      const leftImportedAt = timestamp(left.email_imported_at || left.created_at || left.date);
      const rightImportedAt = timestamp(right.email_imported_at || right.created_at || right.date);
      return rightImportedAt - leftImportedAt;
    })[0] || null;
}

module.exports = {
  latestImportedReview,
  notificationData,
  notificationIdentifier,
  notificationRouteIntent,
};
