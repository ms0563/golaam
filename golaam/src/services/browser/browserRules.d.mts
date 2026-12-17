// Types for browserRules.mjs, which Golaam-Web's server imports as plain JavaScript.
export declare const CONTROL_LAPSE_MS: number
export declare function controlLapsed(touchedMs: number, now?: number): boolean
export declare const MAX_OWN_TABS: number
export declare function tabsToClose(own: string[], keep?: Set<string>, max?: number): string[]
