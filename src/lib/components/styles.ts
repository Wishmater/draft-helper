/** Shared utility class strings so inputs and badges stay consistent. */

export const inputClass =
	'min-h-9 w-full rounded-md border border-line bg-surface-raised px-2.5 py-1.5 text-sm text-ink placeholder:text-muted/50 transition-colors hover:border-line focus:border-gold/60';

export const nameInputClass =
	'w-full rounded-md border border-transparent bg-transparent px-1 py-0.5 font-display text-base tracking-wide text-ink uppercase transition-colors hover:border-line-subtle focus:border-line';

export const headingInputClass =
	'w-full rounded-md border border-transparent bg-transparent px-0 py-0.5 font-display text-2xl tracking-wide text-ink uppercase transition-colors hover:border-line-subtle focus:border-line sm:text-3xl';

export const labelClass =
	'block font-display text-[0.65rem] tracking-[0.14em] text-muted uppercase';

export const cardClass = 'rounded-xl border border-line-subtle bg-surface/70';

export const badgeClass =
	'inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[0.62rem] font-medium tracking-wide uppercase';

export const badgeGoldClass = `${badgeClass} border-gold/30 bg-gold/10 text-gold`;
export const badgeDangerClass = `${badgeClass} border-danger/30 bg-danger/10 text-danger`;
export const badgeInfoClass = `${badgeClass} border-info/30 bg-info/10 text-info`;
export const badgeSuccessClass = `${badgeClass} border-success/30 bg-success/10 text-success`;
export const badgeManualClass = `${badgeClass} border-line bg-surface-raised text-muted`;

export const buttonBaseClass =
	'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40';

export const buttonPrimaryClass = `${buttonBaseClass} border-gold bg-gold text-page hover:bg-gold/90`;
export const buttonSecondaryClass = `${buttonBaseClass} border-line bg-surface text-ink hover:border-muted/60 hover:bg-surface-raised`;
export const buttonDangerClass = `${buttonBaseClass} border-danger/40 bg-danger/10 text-danger hover:bg-danger/20`;
export const iconButtonClass =
	'inline-flex size-8 items-center justify-center rounded-md border border-line bg-surface text-xs text-muted transition-colors hover:border-muted/60 hover:text-ink disabled:cursor-not-allowed disabled:opacity-30';

export const sectionHeadingClass =
	'font-display text-xl tracking-wide text-ink uppercase sm:text-2xl';
