// Ordmärke för header och sidfot. inverted = ljus variant på mörk bakgrund.
export default function Logo({ inverted = false }: { inverted?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className={`relative inline-flex h-8 w-8 items-center justify-center rounded-lg text-sm font-bold ${inverted ? 'bg-white text-slate-900' : 'bg-slate-900 text-white'}`}
      >
        Z
        <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-accent-500 ring-2 ring-white" />
      </span>
      <span className={`text-[17px] font-semibold tracking-tight ${inverted ? 'text-white' : 'text-slate-900'}`}>
        Zoltra <span className={inverted ? 'text-slate-400' : 'text-slate-500'}>Leads</span>
      </span>
    </span>
  )
}
