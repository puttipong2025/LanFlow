export function CountryFlag({ country }: { country: "th" | "la" }) {
  return country === "th" ? <span aria-hidden="true" className="inline-flex h-4 w-6 shrink-0 flex-col overflow-hidden rounded-sm">
    <span className="flex-1 bg-red-700" /><span className="flex-1 bg-white" /><span className="grow-[2] bg-blue-950" /><span className="flex-1 bg-white" /><span className="flex-1 bg-red-700" />
  </span> : <span aria-hidden="true" className="relative inline-flex h-4 w-6 shrink-0 flex-col overflow-hidden rounded-sm bg-blue-900"><span className="h-1 bg-red-600" /><span className="mt-auto h-1 bg-red-600" /><span className="absolute left-1/2 top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white" /></span>;
}
