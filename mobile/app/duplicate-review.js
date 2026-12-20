import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../services/api';
import { invalidateExpenseMutationCaches } from '../services/expenseMutationEffects';
import { useAdaptiveLayout } from '../contexts/AdaptiveLayoutContext';
import { colors, radius } from '../theme/tokens';
const { buildDuplicateComparison, humanizeMatchReason } = require('../services/duplicateComparison');

function firstParam(value) {
  return Array.isArray(value) ? value[0] : value;
}

function formatDate(value) {
  if (!value) return 'Date unavailable';
  const date = new Date(`${`${value}`.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(date.getTime())) return `${value}`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function sourceLabel(source) {
  if (source === 'email') return 'Gmail import';
  if (source === 'camera') return 'Receipt scan';
  if (source === 'share') return 'Shared receipt';
  if (source === 'financekit') return 'Apple transaction';
  if (source === 'bank') return 'Bank transaction';
  if (source === 'manual') return 'Manual entry';
  return 'Expense';
}

function paymentLabel(expense = {}) {
  if (!expense.payment_method || expense.payment_method === 'unknown') return null;
  const card = expense.card_label || (expense.card_last4 ? `Card ending ${expense.card_last4}` : null);
  return [expense.payment_method, card].filter(Boolean).join(' · ');
}

function ExpenseComparison({ label, expense, accent = false }) {
  const details = [
    expense.category_name,
    paymentLabel(expense),
    expense.place_name || expense.address,
    Number(expense.item_count) > 0 ? `${expense.item_count} item${Number(expense.item_count) === 1 ? '' : 's'}` : null,
  ].filter(Boolean);

  return (
    <View style={[styles.expenseBand, accent && styles.expenseBandAccent]}>
      <View style={styles.bandHeader}>
        <Text style={styles.bandLabel}>{label}</Text>
        <Text style={styles.source}>{sourceLabel(expense.source)}</Text>
      </View>
      <View style={styles.amountRow}>
        <View style={styles.merchantWrap}>
          <Text style={styles.merchant} numberOfLines={2}>{expense.merchant || expense.description || 'Untitled expense'}</Text>
          <Text style={styles.date}>{formatDate(expense.date)}</Text>
        </View>
        <Text style={styles.amount}>${Math.abs(Number(expense.amount || 0)).toFixed(2)}</Text>
      </View>
      {details.length ? <Text style={styles.details}>{details.join(' · ')}</Text> : null}
    </View>
  );
}

function ComparisonDetails({ comparison, incomingLabel }) {
  return (
    <View style={styles.detailSection}>
      <View style={styles.detailSectionHeader}>
        <View>
          <Text style={styles.detailTitle}>Compare details</Text>
          <Text style={styles.detailSummary}>
            {comparison.match_count} match{comparison.match_count === 1 ? '' : 'es'} · {comparison.difference_count} difference{comparison.difference_count === 1 ? '' : 's'}
          </Text>
        </View>
        <Ionicons name="options-outline" size={19} color={colors.textMuted} />
      </View>
      <View style={styles.compareColumnLabels}>
        <Text style={[styles.compareColumnLabel, styles.compareFieldSpacer]}>Field</Text>
        <Text style={styles.compareColumnLabel}>{incomingLabel}</Text>
        <Text style={styles.compareColumnLabel}>Existing</Text>
      </View>
      {comparison.rows.map((row) => (
        <View key={row.label} style={styles.compareRow}>
          <View style={styles.compareField}>
            <Ionicons
              name={row.matches ? 'checkmark-circle-outline' : 'alert-circle-outline'}
              size={15}
              color={row.matches ? colors.success : colors.warning}
            />
            <Text style={styles.compareFieldLabel}>{row.label}</Text>
          </View>
          <Text style={[styles.compareValue, !row.matches && styles.compareValueDifferent]} numberOfLines={3}>{row.incoming}</Text>
          <Text style={[styles.compareValue, !row.matches && styles.compareValueDifferent]} numberOfLines={3}>{row.existing}</Text>
        </View>
      ))}
    </View>
  );
}

function ItemEvidence({ label, expense }) {
  const items = Array.isArray(expense?.items) ? expense.items.filter((item) => item?.description).slice(0, 8) : [];
  return (
    <View style={styles.itemEvidenceColumn}>
      <Text style={styles.itemEvidenceLabel}>{label}</Text>
      {items.length ? items.map((item, index) => (
        <View key={item.id || `${item.description}-${index}`} style={styles.itemEvidenceRow}>
          <Text style={styles.itemEvidenceName} numberOfLines={2}>{item.description}</Text>
          {Number.isFinite(Number(item.amount)) ? (
            <Text style={styles.itemEvidenceAmount}>${Math.abs(Number(item.amount)).toFixed(2)}</Text>
          ) : null}
        </View>
      )) : <Text style={styles.itemEvidenceEmpty}>No item details available</Text>}
    </View>
  );
}

function hasValue(value, { unknown = false } = {}) {
  if (value == null || `${value}`.trim() === '') return false;
  return !unknown || value !== 'unknown';
}

function mergePreviewRows(existing = {}, imported = {}) {
  const location = existing.place_name || existing.address;
  const importedLocation = imported.place_name || imported.address;
  return [
    { label: 'Amount and date', value: `$${Math.abs(Number(existing.amount || 0)).toFixed(2)} · ${formatDate(existing.date)}`, source: 'Manual' },
    { label: 'Category', value: existing.category_name || 'Unassigned', source: 'Manual' },
    { label: 'Notes', value: existing.notes || imported.notes || 'None', source: existing.notes ? 'Manual' : imported.notes ? 'Import fills blank' : 'No change' },
    { label: 'Payment', value: paymentLabel(existing) || paymentLabel(imported) || 'Unknown', source: hasValue(existing.payment_method, { unknown: true }) ? 'Manual' : hasValue(imported.payment_method, { unknown: true }) ? 'Import fills blank' : 'No change' },
    { label: 'Location', value: location || importedLocation || 'None', source: location ? 'Manual' : importedLocation ? 'Import fills blank' : 'No change' },
    { label: 'Receipt items', value: Number(existing.item_count || 0) > 0 ? `${existing.item_count} manual items` : Number(imported.item_count || 0) > 0 ? `${imported.item_count} imported items` : 'None', source: Number(existing.item_count || 0) > 0 ? 'Manual' : Number(imported.item_count || 0) > 0 ? 'Import fills blank' : 'No change' },
    { label: 'Privacy and budget', value: `${existing.is_private ? 'Private' : 'Shared'} · ${existing.exclude_from_budget ? 'Track only' : 'Counts toward budget'}`, source: 'Manual' },
  ];
}

export default function DuplicateReviewScreen() {
  const params = useLocalSearchParams();
  const router = useRouter();
  const layout = useAdaptiveLayout();
  const expenseId = firstParam(params.expense_id);
  const flagId = firstParam(params.flag_id);
  const [expense, setExpense] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actioning, setActioning] = useState('');
  const [mergeResult, setMergeResult] = useState(null);

  async function load() {
    if (!expenseId) {
      setError('This expense is no longer available.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      setExpense(await api.get(`/expenses/${expenseId}`, { dedupe: false }));
    } catch (err) {
      setError(err?.message || 'Could not load this comparison.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [expenseId]);

  const flag = useMemo(() => {
    const flags = Array.isArray(expense?.duplicate_flags) ? expense.duplicate_flags : [];
    return flags.find((entry) => entry.id === flagId) || flags[0] || null;
  }, [expense, flagId]);
  const counterpart = flag?.duplicate_expense || null;
  const reasons = Array.isArray(flag?.match_reasons) ? flag.match_reasons : [];
  const comparison = useMemo(
    () => buildDuplicateComparison(expense || {}, counterpart || {}),
    [expense, counterpart]
  );
  const detailSources = ['email', 'camera', 'share', 'forwarded_email'];
  const settlementSources = ['refund', 'financekit', 'bank'];
  const canMergeIntoExisting = flag?.can_replace_duplicate === true && (
    (counterpart?.source === 'manual' && expense?.source !== 'manual')
    || (settlementSources.includes(expense?.source) && detailSources.includes(counterpart?.source))
  );

  async function resolve(action) {
    if (!flag?.id || actioning) return;
    setActioning(action);
    try {
      const result = await api.post(`/expenses/${expenseId}/duplicates/${flag.id}/resolve`, { action });
      await invalidateExpenseMutationCaches();
      if (action === 'merge_existing' && result?.merge_summary?.event_id) {
        setMergeResult(result);
        setActioning('');
        return;
      }
      router.replace('/review-queue');
    } catch (err) {
      Alert.alert('Could not save decision', err?.message || 'Please try again.');
      setActioning('');
    }
  }

  async function undoMerge() {
    const mergeEventId = mergeResult?.merge_summary?.event_id;
    if (!mergeEventId || actioning) return;
    setActioning('undo');
    try {
      await api.post(`/expenses/merges/${mergeEventId}/undo`, {});
      await invalidateExpenseMutationCaches();
      router.replace('/review-queue');
    } catch (err) {
      Alert.alert('Could not undo merge', err?.message || 'Please try again.');
      setActioning('');
    }
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.center} edges={['left', 'right', 'bottom']}>
        <ActivityIndicator color={colors.text} />
        <Text style={styles.loadingText}>Loading comparison...</Text>
      </SafeAreaView>
    );
  }

  if (error || !expense || !flag || !counterpart) {
    return (
      <SafeAreaView style={styles.center} edges={['left', 'right', 'bottom']}>
        <Ionicons name="checkmark-circle-outline" size={30} color={colors.textMuted} />
        <Text style={styles.emptyTitle}>{error ? 'Comparison unavailable' : 'Already resolved'}</Text>
        <Text style={styles.emptyBody}>{error || 'This match no longer needs a decision.'}</Text>
        {error ? (
          <TouchableOpacity style={styles.retryButton} onPress={load}>
            <Text style={styles.retryText}>Try again</Text>
          </TouchableOpacity>
        ) : null}
      </SafeAreaView>
    );
  }


  if (mergeResult) {
    return (
      <SafeAreaView style={styles.center} edges={['left', 'right', 'bottom']}>
        <Ionicons name="checkmark-circle-outline" size={36} color={colors.success} />
        <Text style={styles.emptyTitle}>Expenses merged</Text>
        <Text style={styles.emptyBody}>Your existing expense stayed in place and supporting details were added from the import.</Text>
        <TouchableOpacity style={[styles.primaryButton, styles.resultButton]} onPress={() => router.replace({ pathname: '/expense/[id]', params: { id: mergeResult.surviving_expense_id } })}>
          <Text style={styles.primaryText}>View merged expense</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.textButton} disabled={Boolean(actioning)} onPress={undoMerge}>
          {actioning === 'undo' ? <ActivityIndicator color={colors.textMuted} /> : <Text style={styles.textButtonLabel}>Undo merge</Text>}
        </TouchableOpacity>
        <Text style={styles.undoNote}>Undo is available here for 10 minutes.</Text>
      </SafeAreaView>
    );
  }

  const newLabel = expense.source === 'email' ? 'This import' : 'New expense';
  return (
    <SafeAreaView style={styles.safeArea} edges={['left', 'right', 'bottom']}>
      <Stack.Screen options={{ title: 'Possible duplicate', headerBackTitle: 'Back' }} />
      <ScrollView contentContainerStyle={[
        styles.content,
        { maxWidth: Math.min(layout.maxWidths.dashboard, layout.availableWidth) },
      ]}>
        <View style={styles.intro}>
          <Text style={styles.eyebrow}>Review match</Text>
          <Text style={styles.title}>Do these represent the same purchase?</Text>
          <Text style={styles.subtitle}>Nothing will be removed until you choose.</Text>
        </View>

        <View style={[styles.comparisonWorkspace, layout.isTwoPane && styles.comparisonWorkspaceWide]}>
          <ExpenseComparison label={newLabel} expense={expense} accent />
          <View style={[styles.connector, layout.isTwoPane ? styles.connectorWide : styles.connectorCompact]}>
            <View style={[styles.connectorLine, layout.isTwoPane ? styles.connectorLineWide : styles.connectorLineCompact]} />
            <View style={[styles.connectorIcon, layout.isTwoPane ? styles.connectorIconWide : styles.connectorIconCompact]}>
              <Ionicons name="git-compare-outline" size={16} color={colors.warning} />
            </View>
            <View style={[styles.connectorLine, layout.isTwoPane ? styles.connectorLineWide : styles.connectorLineCompact]} />
          </View>
          <ExpenseComparison label="Existing expense" expense={counterpart} />
        </View>

        <ComparisonDetails comparison={comparison} incomingLabel={newLabel} />

        {(Array.isArray(expense.items) && expense.items.length > 0) || (Array.isArray(counterpart.items) && counterpart.items.length > 0) ? (
          <View style={styles.itemsEvidence}>
            <Text style={styles.detailTitle}>Item evidence</Text>
            <View style={[styles.itemsEvidenceColumns, !layout.isTwoPane && styles.itemsEvidenceColumnsCompact]}>
              <ItemEvidence label={newLabel} expense={expense} />
              <ItemEvidence label="Existing expense" expense={counterpart} />
            </View>
          </View>
        ) : null}

        {canMergeIntoExisting ? (
          <View style={styles.mergePreview}>
            <View style={styles.mergePreviewHeader}>
              <Ionicons name="layers-outline" size={18} color={colors.success} />
              <Text style={styles.mergePreviewTitle}>Merge preview</Text>
            </View>
            <Text style={styles.mergePreviewBody}>Your existing expense stays. The import fills blank details and adds receipt items when none are present.</Text>
            <View style={styles.mergeFieldList}>
              {mergePreviewRows(counterpart, expense).map((row) => (
                <View key={row.label} style={styles.mergeFieldRow}>
                  <View style={styles.mergeFieldCopy}>
                    <Text style={styles.mergeFieldLabel}>{row.label}</Text>
                    <Text style={styles.mergeFieldValue} numberOfLines={2}>{row.value}</Text>
                  </View>
                  <Text style={[styles.mergeFieldSource, row.source === 'Import fills blank' && styles.mergeFieldSourceImported]}>{row.source}</Text>
                </View>
              ))}
            </View>
            {Number(counterpart.item_count || 0) === 0 && Number(expense.item_count || 0) > 0 ? (
              <Text style={styles.mergePreviewAccent}>
                {expense.item_count} imported item{Number(expense.item_count) === 1 ? '' : 's'} will be added.
              </Text>
            ) : Number(counterpart.item_count || 0) > 0 && Number(expense.item_count || 0) > 0 ? (
              <Text style={styles.mergePreviewMuted}>The manual expense already has items, so its item list will stay unchanged.</Text>
            ) : null}
          </View>
        ) : null}

        <View style={styles.evidence}>
          <Text style={styles.evidenceTitle}>Why it was flagged</Text>
          <View style={styles.reasonWrap}>
            {(reasons.length ? reasons : [`${flag.confidence || 'Possible'} match`]).map((reason) => (
              <View key={reason} style={styles.reasonChip}>
                <Ionicons name="checkmark" size={13} color={colors.warning} />
                <Text style={styles.reasonText}>{humanizeMatchReason(reason)}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={styles.actions}>
          <TouchableOpacity
            style={styles.primaryButton}
            disabled={Boolean(actioning)}
            onPress={() => resolve(canMergeIntoExisting ? 'merge_existing' : 'keep_existing')}
          >
            {actioning === (canMergeIntoExisting ? 'merge_existing' : 'keep_existing') ? <ActivityIndicator color={colors.textInverse} /> : (
              <>
                <Ionicons name={canMergeIntoExisting ? 'layers-outline' : 'archive-outline'} size={18} color={colors.textInverse} />
                <Text style={styles.primaryText}>{canMergeIntoExisting ? 'Merge into existing' : 'Keep existing'}</Text>
              </>
            )}
          </TouchableOpacity>
          {canMergeIntoExisting ? (
            <TouchableOpacity style={styles.secondaryButton} disabled={Boolean(actioning)} onPress={() => resolve('keep_existing')}>
              {actioning === 'keep_existing' ? <ActivityIndicator color={colors.text} /> : (
                <>
                  <Ionicons name="archive-outline" size={18} color={colors.text} />
                  <Text style={styles.secondaryText}>Keep existing only</Text>
                </>
              )}
            </TouchableOpacity>
          ) : null}
          {flag.can_replace_duplicate ? (
            <TouchableOpacity style={styles.secondaryButton} disabled={Boolean(actioning)} onPress={() => resolve('keep_new')}>
              {actioning === 'keep_new' ? <ActivityIndicator color={colors.text} /> : (
                <>
                  <Ionicons name="swap-horizontal-outline" size={18} color={colors.text} />
                  <Text style={styles.secondaryText}>Keep {expense.source === 'email' ? 'this import' : 'new expense'}</Text>
                </>
              )}
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={styles.textButton} disabled={Boolean(actioning)} onPress={() => resolve('keep_both')}>
            {actioning === 'keep_both' ? <ActivityIndicator color={colors.textMuted} /> : <Text style={styles.textButtonLabel}>These are different. Keep both</Text>}
          </TouchableOpacity>
          {!flag.can_replace_duplicate ? (
            <Text style={styles.ownershipNote}>The existing expense belongs to another household member, so it cannot be removed here.</Text>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', padding: 28 },
  content: { width: '100%', alignSelf: 'center', paddingBottom: 36 },
  loadingText: { color: colors.textMuted, marginTop: 12, fontSize: 14 },
  intro: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 20 },
  eyebrow: { color: colors.warning, fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  title: { color: colors.text, fontSize: 25, lineHeight: 31, fontWeight: '700', marginTop: 7 },
  subtitle: { color: colors.textMuted, fontSize: 14, lineHeight: 20, marginTop: 7 },
  comparisonWorkspace: { width: '100%' },
  comparisonWorkspaceWide: { flexDirection: 'row', alignItems: 'stretch', paddingHorizontal: 20 },
  expenseBand: { flex: 1, minWidth: 0, paddingHorizontal: 20, paddingVertical: 18, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.borderSubtle, backgroundColor: colors.surface },
  expenseBandAccent: { borderLeftWidth: 3, borderLeftColor: colors.warning, backgroundColor: colors.surfaceRaised },
  bandHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  bandLabel: { color: colors.text, fontSize: 13, fontWeight: '700' },
  source: { color: colors.textSubtle, fontSize: 12 },
  amountRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 16, marginTop: 14 },
  merchantWrap: { flex: 1, minWidth: 0 },
  merchant: { color: colors.text, fontSize: 18, lineHeight: 23, fontWeight: '600' },
  date: { color: colors.textMuted, fontSize: 13, marginTop: 4 },
  amount: { color: colors.text, fontSize: 24, lineHeight: 29, fontWeight: '700' },
  details: { color: colors.textSubtle, fontSize: 12, lineHeight: 18, marginTop: 13 },
  connector: { alignItems: 'center' },
  connectorCompact: { flexDirection: 'row', height: 44, paddingHorizontal: 20 },
  connectorWide: { width: 54, flexDirection: 'column', paddingHorizontal: 10, paddingVertical: 10 },
  connectorLine: { flex: 1, backgroundColor: colors.border },
  connectorLineCompact: { height: 1 },
  connectorLineWide: { width: 1 },
  connectorIcon: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, backgroundColor: colors.warningMuted, borderWidth: 1, borderColor: colors.warningBorder },
  connectorIconCompact: { marginHorizontal: 10 },
  connectorIconWide: { marginVertical: 10 },
  detailSection: { marginHorizontal: 20, paddingVertical: 20, borderBottomWidth: 1, borderBottomColor: colors.borderSubtle },
  detailSectionHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 14 },
  detailTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  detailSummary: { color: colors.textSubtle, fontSize: 12, marginTop: 4 },
  compareColumnLabels: { flexDirection: 'row', alignItems: 'center', paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.borderStrong },
  compareColumnLabel: { flex: 1, minWidth: 0, color: colors.textSubtle, fontSize: 10, fontWeight: '700', textTransform: 'uppercase' },
  compareFieldSpacer: { flex: 0.72 },
  compareRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: colors.borderSubtle, gap: 10 },
  compareField: { flex: 0.72, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 },
  compareFieldLabel: { flex: 1, color: colors.textMuted, fontSize: 12, lineHeight: 17, fontWeight: '600' },
  compareValue: { flex: 1, minWidth: 0, color: colors.text, fontSize: 12, lineHeight: 17 },
  compareValueDifferent: { color: colors.warning },
  itemsEvidence: { marginHorizontal: 20, paddingVertical: 20, borderBottomWidth: 1, borderBottomColor: colors.borderSubtle },
  itemsEvidenceColumns: { flexDirection: 'row', gap: 18, marginTop: 13 },
  itemsEvidenceColumnsCompact: { flexDirection: 'column' },
  itemEvidenceColumn: { flex: 1, minWidth: 0 },
  itemEvidenceLabel: { color: colors.textSubtle, fontSize: 11, fontWeight: '700', textTransform: 'uppercase', marginBottom: 6 },
  itemEvidenceRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.borderSubtle },
  itemEvidenceName: { flex: 1, color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  itemEvidenceAmount: { color: colors.text, fontSize: 12, fontWeight: '600' },
  itemEvidenceEmpty: { color: colors.textDisabled, fontSize: 12, lineHeight: 17, paddingVertical: 8 },
  evidence: { paddingHorizontal: 20, paddingVertical: 22 },
  evidenceTitle: { color: colors.text, fontSize: 14, fontWeight: '600', marginBottom: 11 },
  reasonWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  reasonChip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 7, borderRadius: radius.xs, backgroundColor: colors.warningMuted, borderWidth: 1, borderColor: colors.warningBorder },
  reasonText: { color: colors.textMuted, fontSize: 12 },
  mergePreview: { marginHorizontal: 20, marginBottom: 22, padding: 14, borderRadius: radius.sm, backgroundColor: colors.successMuted, borderWidth: 1, borderColor: colors.successBorder },
  mergePreviewHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  mergePreviewTitle: { color: colors.text, fontSize: 14, fontWeight: '700' },
  mergePreviewBody: { color: colors.textMuted, fontSize: 13, lineHeight: 19, marginTop: 9 },
  mergePreviewAccent: { color: colors.success, fontSize: 12, lineHeight: 18, fontWeight: '600', marginTop: 8 },
  mergePreviewMuted: { color: colors.textSubtle, fontSize: 12, lineHeight: 18, marginTop: 8 },
  mergeFieldList: { marginTop: 12, borderTopWidth: 1, borderTopColor: colors.successBorder },
  mergeFieldRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.successBorder },
  mergeFieldCopy: { flex: 1, minWidth: 0 },
  mergeFieldLabel: { color: colors.textSubtle, fontSize: 11, marginBottom: 2 },
  mergeFieldValue: { color: colors.text, fontSize: 13, lineHeight: 17, fontWeight: '600' },
  mergeFieldSource: { color: colors.textMuted, fontSize: 10, fontWeight: '700', textTransform: 'uppercase', maxWidth: 92, textAlign: 'right' },
  mergeFieldSourceImported: { color: colors.success },
  actions: { paddingHorizontal: 20, gap: 10 },
  primaryButton: { minHeight: 50, borderRadius: radius.sm, backgroundColor: colors.text, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  primaryText: { color: colors.textInverse, fontSize: 15, fontWeight: '700' },
  secondaryButton: { minHeight: 50, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surfaceRaised, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  secondaryText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  textButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  textButtonLabel: { color: colors.textMuted, fontSize: 14, fontWeight: '600' },
  ownershipNote: { color: colors.textSubtle, fontSize: 12, lineHeight: 18, textAlign: 'center', paddingHorizontal: 10 },
  emptyTitle: { color: colors.text, fontSize: 20, fontWeight: '700', marginTop: 13 },
  emptyBody: { color: colors.textMuted, fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 7 },
  retryButton: { marginTop: 18, paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.sm, backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border },
  retryText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  resultButton: { alignSelf: 'stretch', marginTop: 22 },
  undoNote: { color: colors.textDisabled, fontSize: 12, marginTop: 4 },
});
