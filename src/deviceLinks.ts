import { ALL_DEVICES_URL, DEVICE_IDS, DEVICE_URL_TEMPLATE } from "./constants";

// The URLs and the device -> id map are in constants.ts.
export { ALL_DEVICES_URL, DEVICE_IDS, DEVICE_URL_TEMPLATE };

/** URL for a device, or undefined when it has no id mapped above. */
export function deviceUrl(
  device: string | undefined,
  ids: Readonly<Record<string, string>> = DEVICE_IDS,
  template: string = DEVICE_URL_TEMPLATE,
): string | undefined {
  if (!device || !Object.hasOwn(ids, device)) return undefined;
  return template.replace("{id}", encodeURIComponent(ids[device]));
}

export interface CardLinks {
  all: string;
  device?: string;
}

export function cardLinks(device: string | undefined): CardLinks {
  return { all: ALL_DEVICES_URL, device: deviceUrl(device) };
}

/** Only web links are ever opened. */
export function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}
