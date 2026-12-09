import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { showcases } from "../src/pages/welcome/story";
import { DEFAULT_PUBLIC_APPEARANCE } from "../src/stores/use-appearance-store";

const publicFile = (url: string) => resolve(import.meta.dir, "../public", url.replace(/^\//, ""));

test("the default brand film and poster are local and the obsolete reel is gone", () => {
    const { authVideoUrl, authVideoPosterUrl } = DEFAULT_PUBLIC_APPEARANCE;
    expect(authVideoUrl).toStartWith("/brand/");
    expect(authVideoPosterUrl).toStartWith("/brand/");
    const film = Bun.file(publicFile(authVideoUrl));
    const poster = Bun.file(publicFile(authVideoPosterUrl));
    expect(film.size).toBeGreaterThan(100_000);
    expect(film.size).toBeLessThan(8_000_000);
    expect(poster.size).toBeGreaterThan(1_000);
    expect(poster.size).toBeLessThan(100_000);
    expect(existsSync(publicFile("/welcome/charge/sequence.mp4"))).toBe(false);
});

test("the welcome workbench cards keep their routes and use lightweight local covers", () => {
    expect(showcases.map((item) => item.href)).toEqual(["/video-replication", "/studio", "/interior"]);
    const covers = showcases.map(({ image }) => Bun.file(publicFile(image)));
    for (const cover of covers) {
        expect(cover.type).toBe("image/webp");
        expect(cover.size).toBeGreaterThan(0);
    }
    expect(covers.reduce((sum, cover) => sum + cover.size, 0)).toBeLessThan(128_000);
});
