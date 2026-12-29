/** «**3** pessoas», para as linhas de totais. */
export const counted = (n: number, one: string, many: string) => (
  <>
    <strong>{n}</strong> {n === 1 ? one : many}
  </>
);
