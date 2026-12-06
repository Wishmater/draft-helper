import type { DraftPosition } from './workspace';

export const DRAFT_POSITIONS: readonly DraftPosition[] = [1, 2, 3, 4, 5];

export const DRAFT_POSITION_LABELS: Record<DraftPosition, string> = {
	1: 'Carry',
	2: 'Mid',
	3: 'Offlane',
	4: 'Support',
	5: 'Hard support'
};

export function positionLabel(position: DraftPosition | undefined): string {
	if (position === undefined) return 'Position unset';
	return `P${position} · ${DRAFT_POSITION_LABELS[position]}`;
}
