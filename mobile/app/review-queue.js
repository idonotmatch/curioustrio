import { View, Text, FlatList, StyleSheet, RefreshControl, Pressable, ActivityIndicator } from 'react-native';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { ActionNotice } from '../components/ActionNotice';
import { DismissReasonSheet } from '../components/DismissReasonSheet';
import { SkippedImportsList } from '../components/SkippedImportsList';
import { usePendingExpenses, removePendingExpense, restorePendingExpense } from '../hooks/usePendingExpenses';
import { usePendingExpenseCount } from '../hooks/usePendingExpenseCount';
import { ReviewQueueItem, reviewQueueGroup } from '../components/ReviewQueueItem';
import { ReviewQueuePreviewPane } from '../components/ReviewQueuePreviewPane';
import { api } from '../services/api';
import { patchExpenseInCachedLists, removeExpenseFromCachedLists, removeExpenseSnapshot, saveExpenseSnapshot } from '../services/expenseLocalStore';
import { invalidateExpenseMutationCaches } from '../services/expenseMutationEffects';
import { colors } from '../theme/tokens';
import { EmptyState, InlineError } from '../components/ui/States';
import { useAdaptiveLayout } from '../contexts/AdaptiveLayoutContext';
import { AdaptiveProtectedRegion, AdaptiveSafeArea } from '../components/layout/AdaptiveLayout';
const { pendingActionCount } = require('../services/reviewQueuePresentation');
const { latestImportedReview } = require('../services/notificationNavigation');

function buildQueueRows(expenses = []) {
  return expenses
    .map((expense, index) => ({ expense, index, priority: reviewQueueGroup(expense).priority }))
    .sort((left, right) => left.priority - right.priority || left.index - right.index)
    .map(({ expense }) => expense);
}

function LoadingRows() {
  return (
    <View style={styles.loadingRows}>
      {[0, 1, 2].map((index) => (
        <View key={index} style={styles.loadingRow}>
          <View style={styles.loadingLineWide} />
          <View style={styles.loadingLine} />
          <View style={styles.loadingLineShort} />
        </View>
      ))}
    </View>
  );
}

export default function ReviewQueueScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const layout = useAdaptiveLayout();
  const { expenses, loading, loadingMore, hasMore, error, refresh, loadMore, isUsingMockData, resolveMockExpense } = usePendingExpenses();
  const { count: serverPendingCount, refresh: refreshPendingCount } = usePendingExpenseCount();
  const [displayExpenses, setDisplayExpenses] = useState(expenses);
  const [pendingCountDelta, setPendingCountDelta] = useState(0);
  const [reviewTab, setReviewTab] = useState('pending');
  const [notice, setNotice] = useState('');
  const [dismissingId, setDismissingId] = useState(null);
  const [actioningIds, setActioningIds] = useState(() => new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [batchActioning, setBatchActioning] = useState('');
  const [activeReviewId, setActiveReviewId] = useState(null);
  const actioningIdsRef = useRef(new Set());
  const serverPendingCountRef = useRef(serverPendingCount);
  const handledNotificationRef = useRef(null);
  const queueRows = useMemo(() => buildQueueRows(displayExpenses), [displayExpenses]);
  const totalActions = isUsingMockData
    ? displayExpenses.length
    : pendingActionCount({
      loadedCount: displayExpenses.length,
      serverCount: serverPendingCount,
      optimisticDelta: pendingCountDelta,
    });
  const selectedExpenses = useMemo(
    () => displayExpenses.filter((expense) => selectedIds.has(expense.id)),
    [displayExpenses, selectedIds]
  );
  const selectedHasItemsFirst = selectedExpenses.some((expense) => expense?.gmail_review_hint?.review_mode === 'items_first');
  const selectedHasDuplicate = selectedExpenses.some((expense) => Array.isArray(expense?.duplicate_flags) && expense.duplicate_flags.length > 0);
  const canBatchApprove = selectedExpenses.length > 0 && !selectedHasItemsFirst && !selectedHasDuplicate;
  const activeReviewExpense = useMemo(
    () => displayExpenses.find((expense) => expense.id === activeReviewId) || null,
    [activeReviewId, displayExpenses]
  );

  function openFullReviewEntry(entry) {
    const duplicateFlag = Array.isArray(entry?.duplicate_flags) ? entry.duplicate_flags[0] : null;
    if (duplicateFlag?.id) {
      router.push({
        pathname: '/duplicate-review',
        params: { expense_id: entry.id, flag_id: duplicateFlag.id },
      });
      return;
    }
    router.push({
      pathname: '/expense/[id]',
      params: { id: entry.id, expense: JSON.stringify(entry) },
    });
  }

  function openReviewEntry(entry) {
    if (layout.isTwoPane) {
      setActiveReviewId(entry?.id || null);
      return;
    }
    openFullReviewEntry(entry);
  }

  useEffect(() => {
    const fromPush = Array.isArray(params.from_push) ? params.from_push[0] : params.from_push;
    const open = Array.isArray(params.open) ? params.open[0] : params.open;
    const notificationId = Array.isArray(params.notification_id) ? params.notification_id[0] : params.notification_id;
    const notificationKey = notificationId || `${fromPush || ''}:${open || ''}`;
    if (fromPush !== '1' || open !== 'latest' || loading) return;
    if (handledNotificationRef.current === notificationKey) return;

    const target = latestImportedReview(displayExpenses);
    if (!target) {
      if (!error) handledNotificationRef.current = notificationKey;
      return;
    }

    handledNotificationRef.current = notificationKey;
    if (layout.isTwoPane) {
      setActiveReviewId(target.id);
      return;
    }
    openFullReviewEntry(target);
  }, [displayExpenses, error, layout.isTwoPane, loading, params.from_push, params.notification_id, params.open]);

  useEffect(() => { setDisplayExpenses(expenses); }, [expenses]);
  useEffect(() => {
    if (serverPendingCountRef.current === serverPendingCount) return;
    serverPendingCountRef.current = serverPendingCount;
    setPendingCountDelta(0);
  }, [serverPendingCount]);
  useEffect(() => {
    setSelectedIds((current) => new Set([...current].filter((id) => displayExpenses.some((expense) => expense.id === id))));
  }, [displayExpenses]);
  useEffect(() => {
    if (!layout.isTwoPane) return;
    setActiveReviewId((current) => (
      current && displayExpenses.some((expense) => expense.id === current)
        ? current
        : displayExpenses[0]?.id || null
    ));
  }, [displayExpenses, layout.isTwoPane]);
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 1800);
    return () => clearTimeout(timer);
  }, [notice]);

  const remove = (id) => {
    if (!isUsingMockData) setPendingCountDelta((current) => current - 1);
    setDisplayExpenses((prev) => prev.filter((expense) => expense.id !== id));
    removePendingExpense(id);
  };

  const restore = (expense) => {
    if (!expense?.id) return;
    if (!isUsingMockData) setPendingCountDelta((current) => current + 1);
    setDisplayExpenses((prev) => (
      prev.some((item) => item.id === expense.id) ? prev : [expense, ...prev]
    ));
    restorePendingExpense(expense);
  };

  const setActioning = (id, value) => {
    if (!id) return;
    const next = new Set(actioningIdsRef.current);
    if (value) next.add(id);
    else next.delete(id);
    actioningIdsRef.current = next;
    setActioningIds(next);
  };

  function requestDismiss(id) {
    setDismissingId(id);
  }

  function toggleSelection(expense) {
    if (!expense?.id || batchActioning) return;
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(expense.id)) next.delete(expense.id);
      else next.add(expense.id);
      return next;
    });
  }

  function leaveSelectionMode() {
    if (batchActioning) return;
    setSelectionMode(false);
    setSelectedIds(new Set());
  }

  async function runBatch(action, dismissalReason = null) {
    if (!selectedExpenses.length || batchActioning) return;
    if (action === 'approve' && !canBatchApprove) return;
    const selectedSnapshot = [...selectedExpenses];
    const ids = selectedSnapshot.map((expense) => expense.id);
    setBatchActioning(action);
    ids.forEach(remove);
    setDismissingId(null);
    try {
      if (isUsingMockData) {
        ids.forEach(resolveMockExpense);
      } else {
        const result = await api.post('/expenses/pending/batch', {
          action,
          ids,
          ...(action === 'approve' ? {
            review_contexts: Object.fromEntries(selectedSnapshot.map((expense) => [
              expense.id,
              expense?.gmail_review_hint?.review_mode === 'quick_check' ? 'quick_check' : 'full_review',
            ])),
          } : {}),
          ...(action === 'dismiss' ? { dismissal_reason: dismissalReason } : {}),
        });
        const failed = new Set(result?.failed_ids || []);
        selectedSnapshot.filter((expense) => failed.has(expense.id)).forEach(restore);
        if (action === 'dismiss') {
          Promise.all((result?.processed_ids || []).map((id) => Promise.all([
            removeExpenseFromCachedLists(id),
            removeExpenseSnapshot(id),
          ]))).catch(() => {});
        }
        invalidateExpenseMutationCaches().catch(() => {});
        if (failed.size) setNotice(`${result?.processed_count || 0} saved; ${failed.size} still need review`);
        else setNotice(action === 'approve' ? `${ids.length} approved` : `${ids.length} dismissed`);
      }
      setSelectionMode(false);
      setSelectedIds(new Set());
    } catch {
      selectedSnapshot.forEach(restore);
      setNotice(`Could not ${action === 'approve' ? 'approve' : 'dismiss'} selection. Try again.`);
    } finally {
      setBatchActioning('');
    }
  }

  async function dismiss(id, dismissalReason) {
    if (actioningIdsRef.current.has(id)) return;
    const dismissed = displayExpenses.find((entry) => entry.id === id);
    if (isUsingMockData) {
      resolveMockExpense(id);
      remove(id);
      setDismissingId(null);
      setNotice('Dismissed from pending actions');
      return;
    }
    setActioning(id, true);
    remove(id);
    setDismissingId(null);
    setNotice('Dismissed from pending actions');
    try {
      await api.post(`/expenses/${id}/dismiss`, { dismissal_reason: dismissalReason });
      Promise.all([
        removeExpenseFromCachedLists(id),
        removeExpenseSnapshot(id),
        invalidateExpenseMutationCaches(),
      ]).catch(() => {});
    } catch {
      restore(dismissed);
      setNotice('Could not dismiss. Try again.');
    } finally {
      setActioning(id, false);
    }
  }

  async function approve(id) {
    if (actioningIdsRef.current.has(id)) return;
    const item = displayExpenses.find((entry) => entry.id === id);
    if (isUsingMockData) {
      resolveMockExpense(id);
      remove(id);
      setNotice('Approved and moved into your expenses');
      return;
    }
    setActioning(id, true);
    remove(id);
    setNotice('Approved and moved into your expenses');
    try {
      const reviewContext = item?.gmail_review_hint?.review_mode === 'quick_check'
        ? 'quick_check'
        : null;
      const approved = await api.post(`/expenses/${id}/approve`, reviewContext ? { review_context: reviewContext } : {});
      if (approved?.id) {
        Promise.all([
          saveExpenseSnapshot(approved),
          patchExpenseInCachedLists(approved),
          invalidateExpenseMutationCaches(),
        ]).catch(() => {});
      }
    } catch {
      restore(item);
      setNotice('Could not approve. Try again.');
    } finally {
      setActioning(id, false);
    }
  }

  return (
    <AdaptiveSafeArea style={styles.safeArea} edges={['top', 'left', 'right']}>
      <View style={[styles.container, { width: '100%', maxWidth: layout.maxWidths[layout.isTwoPane ? 'dashboard' : 'feed'], alignSelf: 'center' }]}>
        <AdaptiveProtectedRegion>
          <View style={styles.reviewTabs} accessibilityRole="tablist">
            {[{ key: 'pending', label: 'Pending' }, { key: 'skipped', label: 'Skipped' }].map((tab) => (
              <Pressable key={tab.key} accessibilityRole="tab" accessibilityState={{ selected: reviewTab === tab.key }}
                onPress={() => setReviewTab(tab.key)} style={[styles.reviewTab, reviewTab === tab.key && styles.reviewTabActive]}>
                <Text style={[styles.reviewTabText, reviewTab === tab.key && styles.reviewTabTextActive]}>{tab.label}</Text>
              </Pressable>
            ))}
          </View>
        </AdaptiveProtectedRegion>
        {reviewTab === 'skipped' ? (
          <View style={styles.skippedPane}>
          <SkippedImportsList isUsingMockData={isUsingMockData} onRecovered={() => {
            Promise.all([
              refresh({ forceRefresh: true }),
              refreshPendingCount({ forceRefresh: true }),
              invalidateExpenseMutationCaches(),
            ]).catch(() => {});
          }} />
          </View>
        ) : (
        <View style={[styles.reviewWorkspace, layout.isTwoPane && styles.reviewWorkspaceWide]}>
        <FlatList
          style={styles.queuePane}
          data={queueRows}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
              <ReviewQueueItem
                item={item}
                disabled={actioningIds.has(item.id)}
                onOpen={openReviewEntry}
                onApprove={approve}
                onDismiss={requestDismiss}
                selectionMode={selectionMode}
                selected={selectedIds.has(item.id)}
                active={layout.isTwoPane && activeReviewId === item.id}
                onToggleSelection={toggleSelection}
              />
          )}
          refreshControl={<RefreshControl
            refreshing={loading && displayExpenses.length > 0}
            onRefresh={() => Promise.all([
              refresh({ forceRefresh: true }),
              refreshPendingCount({ forceRefresh: true }),
            ])}
            tintColor={colors.text}
          />}
          contentContainerStyle={[styles.list, selectionMode && styles.listSelecting]}
          onEndReached={() => { if (hasMore && !loadingMore) loadMore(); }}
          onEndReachedThreshold={0.35}
          ListHeaderComponent={(
            <AdaptiveProtectedRegion style={styles.header}>
              <Text style={styles.eyebrow}>Pending actions</Text>
              <Text style={styles.title}>
                {loading
                  ? 'Loading review queue'
                  : error
                    ? 'Review queue unavailable'
                    : totalActions > 0
                      ? `${totalActions} import${totalActions === 1 ? '' : 's'} need review`
                      : 'You are caught up'}
              </Text>
              <Text style={styles.subtitle}>Start with duplicates and item checks. Quick confirms can be approved without opening the full expense.</Text>

              {error && totalActions > 0 ? (
                <InlineError
                  title="Showing saved review items"
                  body="The latest queue could not be refreshed. You can keep reviewing these items or try again."
                  actionLabel="Refresh"
                  onAction={() => Promise.all([
                    refresh({ forceRefresh: true }),
                    refreshPendingCount({ forceRefresh: true }),
                  ])}
                  style={styles.staleError}
                />
              ) : null}

              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>{selectionMode ? `${selectedIds.size} selected` : 'Review imports'}</Text>
                {displayExpenses.length > 0 ? (selectionMode ? (
                  <Pressable style={styles.selectButton} onPress={leaveSelectionMode}>
                    <Text style={styles.selectButtonText}>Done</Text>
                  </Pressable>
                ) : (
                  <Pressable style={styles.selectButton} onPress={() => setSelectionMode(true)}>
                    <Ionicons name="checkmark-circle-outline" size={16} color={colors.textMuted} />
                    <Text style={styles.selectButtonText}>Select</Text>
                  </Pressable>
                )) : null}
              </View>
            </AdaptiveProtectedRegion>
          )}
          ListEmptyComponent={
            loading
              ? <LoadingRows />
              : (
              error
                ? (
                  <InlineError
                    title="Could not load review queue"
                    body={error}
                    actionLabel="Try again"
                    onAction={() => Promise.all([
                      refresh({ forceRefresh: true }),
                      refreshPendingCount({ forceRefresh: true }),
                    ])}
                  />
                )
                : (
                  <EmptyState
                    icon="checkmark-circle-outline"
                    title="Review queue clear"
                    body="New imports will appear here only when they need a decision."
                    actionLabel="Check Gmail import"
                    onAction={() => router.push('/gmail-import')}
                    style={styles.emptyState}
                  />
                )
              )
          }
          ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.loadingMore} color={colors.textMuted} /> : null}
        />
        {layout.isTwoPane ? (
          <ReviewQueuePreviewPane
            expense={activeReviewExpense}
            disabled={activeReviewExpense ? actioningIds.has(activeReviewExpense.id) : false}
            onApprove={approve}
            onDismiss={requestDismiss}
            onOpen={openFullReviewEntry}
          />
        ) : null}
        </View>
        )}
        {reviewTab === 'pending' && selectionMode ? (
          <View style={[styles.batchBar, layout.isTwoPane && { right: 390 }]}>
            <View style={styles.batchSummary}>
              <Text style={styles.batchTitle}>{selectedIds.size ? `${selectedIds.size} selected` : 'Choose imports'}</Text>
              <Text style={styles.batchHint}>{selectedHasDuplicate ? 'Duplicates must be compared individually.' : selectedHasItemsFirst ? 'Item-first imports must be opened before approval.' : 'Approve or dismiss this selection together.'}</Text>
            </View>
            <Pressable accessibilityRole="button" disabled={!selectedIds.size || Boolean(batchActioning)} onPress={() => setDismissingId('__bulk__')} style={[styles.batchIconButton, (!selectedIds.size || batchActioning) && styles.batchDisabled]}>
              {batchActioning === 'dismiss' ? <ActivityIndicator color={colors.danger} /> : <Ionicons name="trash-outline" size={20} color={colors.danger} />}
            </Pressable>
            <Pressable accessibilityRole="button" disabled={!canBatchApprove || Boolean(batchActioning)} onPress={() => runBatch('approve')} style={[styles.batchApproveButton, (!canBatchApprove || batchActioning) && styles.batchDisabled]}>
              {batchActioning === 'approve' ? <ActivityIndicator color={colors.textInverse} /> : <><Ionicons name="checkmark" size={18} color={colors.textInverse} /><Text style={styles.batchApproveText}>Approve</Text></>}
            </Pressable>
          </View>
        ) : null}
        <ActionNotice message={notice} />
        <DismissReasonSheet
          visible={!!dismissingId}
          onClose={() => setDismissingId(null)}
          onSelect={(reason) => dismissingId === '__bulk__' ? runBatch('dismiss', reason) : dismiss(dismissingId, reason)}
        />
      </View>
    </AdaptiveSafeArea>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  container: { flex: 1, backgroundColor: colors.background },
  reviewWorkspace: { flex: 1 },
  reviewWorkspaceWide: { flexDirection: 'row' },
  queuePane: { flex: 1, minWidth: 0 },
  skippedPane: { flex: 1, width: '100%', maxWidth: 760, alignSelf: 'center' },
  reviewTabs: { flexDirection: 'row', marginHorizontal: 16, marginVertical: 12, backgroundColor: colors.surface, borderRadius: 8, padding: 3 },
  reviewTab: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', padding: 10, borderRadius: 6 },
  reviewTabActive: { backgroundColor: colors.surfacePressed },
  reviewTabText: { color: colors.textSubtle, fontSize: 14, fontWeight: '600' },
  reviewTabTextActive: { color: colors.text },
  list: { paddingHorizontal: 16, paddingBottom: 16 },
  listSelecting: { paddingBottom: 124 },
  header: {
    paddingTop: 4,
    paddingBottom: 14,
    marginBottom: 10,
    backgroundColor: colors.background,
  },
  eyebrow: {
    color: colors.textSubtle,
    fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 10,
  },
  title: { color: colors.text, fontSize: 28, fontWeight: '700', marginBottom: 8 },
  subtitle: { fontSize: 14, color: colors.textSubtle, lineHeight: 20, marginBottom: 14 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 10,
  },
  sectionTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
  hint: { fontSize: 12, color: colors.textDisabled, letterSpacing: 0.2 },
  selectButton: { minHeight: 44, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 5 },
  selectButtonText: { fontSize: 13, color: colors.textMuted, fontWeight: '600' },
  loadingRows: { paddingTop: 10 },
  loadingRow: {
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.surface,
    gap: 8,
  },
  loadingLineWide: { width: '54%', height: 13, borderRadius: 4, backgroundColor: colors.surfaceRaised },
  loadingLine: { width: '78%', height: 10, borderRadius: 4, backgroundColor: colors.surface },
  loadingLineShort: { width: '42%', height: 10, borderRadius: 4, backgroundColor: colors.surface },
  staleError: { marginTop: 4, marginBottom: 16 },
  emptyState: { marginTop: 20 },
  error: { color: colors.danger, textAlign: 'center', marginTop: 40, lineHeight: 20 },
  loadingMore: { paddingVertical: 20 },
  batchBar: { position: 'absolute', left: 0, right: 0, bottom: 0, minHeight: 96, paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', gap: 10 },
  batchSummary: { flex: 1, minWidth: 0 },
  batchTitle: { color: colors.text, fontSize: 14, fontWeight: '700' },
  batchHint: { color: colors.textSubtle, fontSize: 11, lineHeight: 15, marginTop: 3 },
  batchIconButton: { width: 46, height: 46, borderRadius: 8, borderWidth: 1, borderColor: colors.dangerMuted, alignItems: 'center', justifyContent: 'center' },
  batchApproveButton: { minHeight: 46, borderRadius: 8, backgroundColor: colors.text, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  batchApproveText: { color: colors.textInverse, fontSize: 13, fontWeight: '700' },
  batchDisabled: { opacity: 0.42 },
});
