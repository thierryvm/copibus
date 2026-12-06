import { parseDutyFile, parseLinePackage, parseNetworkIndex } from "@copibus/core";
import type { EveData } from "./duty.ts";

/**
 * Builds Ève's data from the files the PWA ships (public/data): the duty file,
 * the network index and one package per line. `read` returns a file's JSON by
 * its path relative to the data folder.
 */
export async function parseEveData(read: (path: string) => Promise<unknown>): Promise<EveData> {
  const [dutiesJson, indexJson] = await Promise.all([read("duties.json"), read("index.json")]);
  const versions = parseDutyFile(dutiesJson);
  const index = parseNetworkIndex(indexJson);
  const packages = await Promise.all(index.lines.map(async (l) => parseLinePackage(await read(l.file))));
  return { versions, services: packages.flatMap((p) => p.services), packages };
}
