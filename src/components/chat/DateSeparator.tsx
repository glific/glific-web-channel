// The day pill above the first message of each day, as WhatsApp draws it.
export const DateSeparator = ({ label }: { label: string }) => (
  <div className="flex justify-center py-1" role="separator" aria-label={label} data-testid="dateSeparator">
    <span className="rounded-full bg-foreground/70 px-3 py-0.5 text-[11px] font-medium tracking-wide text-background">{label}</span>
  </div>
);

export default DateSeparator;
