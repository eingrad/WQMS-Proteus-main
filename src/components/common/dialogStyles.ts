/**
 * Classes for buttons and dialog footers, shared by the API Keys page and the
 * Dashboard's "Show as offline" dialog. Each button is one complete class
 * list: Tailwind applies two utilities for the same property (h-10 and h-11,
 * say) in stylesheet order, not class order, so don't stack a second one.
 */
export const buttonBase =
  "inline-flex items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50";
export const primaryLook = "bg-brand text-white hover:bg-brand-hover focus-visible:outline-brand";
export const primaryButton = `${buttonBase} h-10 ${primaryLook}`;
export const secondaryButton = `${buttonBase} h-10 border border-line bg-white text-ink hover:bg-brand-light focus-visible:outline-brand`;
export const dangerButton = `${buttonBase} h-10 bg-red-600 text-white hover:bg-red-700 focus-visible:outline-red-600`;

/** The bottom bar of a Modal, holding its buttons. */
export const modalFooter =
  "flex flex-col-reverse gap-2 rounded-b-2xl border-t border-line bg-[#F8FBFE] px-5 py-4 sm:flex-row sm:justify-end";
