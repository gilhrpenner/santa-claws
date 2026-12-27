export function isFlatView(search: string) {
  return new URLSearchParams(search).get("view") === "flat";
}
