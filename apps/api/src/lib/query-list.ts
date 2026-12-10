/** A list filter for Prisma: `{ in: [...] }`, or no filter when the list is empty or missing. */
export const anyOf = <T>(values: T[] | undefined) => (values?.length ? { in: values } : undefined);
