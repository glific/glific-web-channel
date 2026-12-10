// The day pill above the first message of each day, as WhatsApp draws it.
export const DateSeparator = ({ label }: { label: string }) => (
  <div className="flex justify-center py-1" role="separator" aria-label={label} data-testid="dateSeparator">
    <span className="rounded-md bg-muted px-3 py-1 text-xs font-medium text-muted-foreground shadow-sm">{label}</span>
  </div>
);

export default DateSeparator;
