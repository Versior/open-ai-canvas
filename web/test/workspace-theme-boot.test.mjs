import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(([, source]) => source.includes("yingce:theme_store"))[1];

for (const [name, value, expected] of [
    ["new visitor", null, "dark"],
    ["explicit light", '{"version":0,"state":{"theme":"light"}}', "light"],
    ["explicit dark", '{"state":{"theme":"dark"}}', "dark"],
    ["unknown tone", '{"state":{"theme":"auto"}}', "dark"],
    ["null record", "null", "dark"],
    ["invalid JSON", "{", "dark"],
    ["unsupported store version", '{"version":99,"state":{"theme":"light"}}', "dark"],
    ["blocked storage", new Error("storage unavailable"), "dark"],
]) {
    test(`first paint: ${name}`, () => {
        const classes = new Set();
        const root = { style: {}, classList: { toggle: (key, on) => (on ? classes.add(key) : classes.delete(key)) } };
        runInNewContext(script, {
            document: { documentElement: root },
            localStorage: {
                getItem: (key) => {
                    if (value instanceof Error) throw value;
                    if (key === "yingce:theme_store") return value;
                    if (key === "yingce:canvas-theme") return JSON.stringify({ state: { theme: expected === "dark" ? "light" : "dark" }, version: 0 });
                    return null;
                },
            },
        });
        assert.equal(root.style.colorScheme, expected);
        assert.equal(classes.has("dark"), expected === "dark");
    });
}
