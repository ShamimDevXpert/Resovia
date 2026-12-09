import { resolveTxt } from "node:dns/promises";

export type TxtResolver = (name: string) => Promise<string[][]>;

let resolver: TxtResolver = resolveTxt;

/** Tests swap the resolver; production asks the system DNS. */
export const setTxtResolver = (r: TxtResolver | null) => {
  resolver = r ?? resolveTxt;
};

/** Whether `name` has a TXT record equal to `value`. Missing records are simply false. */
export const hasTxtRecord = async (name: string, value: string): Promise<boolean> => {
  try {
    const records = await resolver(name);
    return records.some((chunks) => chunks.join("").trim() === value);
  } catch {
    return false;
  }
};
