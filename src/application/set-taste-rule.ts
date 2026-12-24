import type { SetTasteRule } from '#domain/set-taste-rule.ts';
import type { TasteRule } from '#domain/taste-rule.ts';
import {
  accept,
  answerRequest,
  type Making,
  type PlannedItem,
  type RequestResult,
  refuse,
  type Sender,
  type WritePorts,
} from './answer-request.ts';
import { MAX_PAGE_SIZE } from './ports/page.ts';
import type { Taste } from './ports/taste.ts';

export type TasteRulePorts = WritePorts & {
  taste: Pick<Taste, 'findTasteRule' | 'listTasteRules'>;
};

const shown = (rule: TasteRule) => [{ entity: 'taste_rule', record: rule }] as const;

function saved(before: TasteRule | null, after: TasteRule, { change }: Making): PlannedItem {
  const write = { changes: [change('taste_rule', before, after)] };
  return { reply: accept('saved', [...shown(after)]), write };
}

async function added(
  taste: TasteRulePorts['taste'],
  { kind, text, active = true }: SetTasteRule,
  make: Making,
): Promise<PlannedItem> {
  if (kind === undefined || text === undefined) throw new Error('The schema asks for both');
  const { items } = await taste.listTasteRules({ active: true }, { limit: MAX_PAGE_SIZE });
  const same = items.find((rule) => rule.kind === kind && rule.text === text);
  if (same && active) return { reply: accept('unchanged', [...shown(same)]) };
  const { at, newId } = make;
  return saved(null, { id: newId(), createdAt: at, updatedAt: at, kind, text, active }, make);
}

async function edited(
  taste: TasteRulePorts['taste'],
  id: string,
  { kind, text, active }: SetTasteRule,
  make: Making,
): Promise<PlannedItem> {
  const rule = await taste.findTasteRule(id);
  if (!rule) return { reply: refuse('rule_not_found') };
  const after = {
    ...rule,
    kind: kind ?? rule.kind,
    text: text ?? rule.text,
    active: active ?? rule.active,
  };
  if (after.kind === rule.kind && after.text === rule.text && after.active === rule.active) {
    return { reply: accept('unchanged', [...shown(rule)]) };
  }
  return saved(rule, { ...after, updatedAt: make.at }, make);
}

/** Adds, edits or deactivates one standing preference. Nothing is ever deleted by it. */
export function setTasteRule(
  ports: TasteRulePorts,
  input: SetTasteRule,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'set_taste_rule', input, sender };
  return answerRequest(ports, request, async (make) => [
    input.id === undefined
      ? await added(ports.taste, input, make)
      : await edited(ports.taste, input.id, input, make),
  ]);
}
