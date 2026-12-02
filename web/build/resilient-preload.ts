import type { Plugin } from "vite";

export function resilientPreload(): Plugin {
    return {
        name: "canvas-resilient-preload",
        apply: "build",
        enforce: "post",
        transform(code, id) {
            if (id !== "\0vite/preload-helper.js") return;
            const entry = /function preload\s*\(\s*baseModule\s*,\s*deps\s*,\s*importerUrl\s*\)\s*\{/;
            const seenCheck = /if\s*\(\s*([A-Za-z_$][\w$]*)\s+in\s+([A-Za-z_$][\w$]*)\s*\)\s*return\s*;?/;
            const cssLoad = /if\s*\(\s*([A-Za-z_$][\w$]*)\s*\)\s*return\s+new Promise\(\(\s*([A-Za-z_$][\w$]*)\s*,\s*([A-Za-z_$][\w$]*)\s*\)\s*=>\s*\{/;
            const cssError = /([A-Za-z_$][\w$]*)\.addEventListener\(\s*["']error["']\s*,\s*\(\)\s*=>\s*([A-Za-z_$][\w$]*)\(\s*(?:\/\*[\s\S]*?\*\/\s*)?(?:new\s+)?Error\(\s*`Unable to preload CSS for \$\{([A-Za-z_$][\w$]*)\}`\s*\)\s*\)\s*\)/;
            const modernPreloadOnce = /(?:return\s+)?preloadOnce\s*\(\s*seen\s*,\s*dep\.href\s*,\s*\(\)\s*=>\s*\{/;
            const modernCssError = /rej\(\s*(?:\/\*[\s\S]*?\*\/\s*)?(?:new\s+)?Error\(\s*`Unable to preload CSS for \$\{dep(?:\.href)?\}`\s*\)\s*\)/;
            const modernCssListener = /([A-Za-z_$][\w$]*)\.addEventListener\(\s*["']error["']\s*,\s*([A-Za-z_$][\w$]*)\s*\);/;
            const seenMatch = code.match(seenCheck);
            const cssLoadMatch = code.match(cssLoad);
            const cssErrorMatch = code.match(cssError);
            const modernCssListenerMatch = code.match(modernCssListener);
            const modernHelper = code.match(modernPreloadOnce) && code.match(modernCssError);
            if (!code.match(entry) || (!modernHelper && (!seenMatch || !cssLoadMatch || !cssErrorMatch))) {
                throw new Error("Vite preload helper changed; update the resource preload adapter");
            }
            let transformed = code.replace(
                entry,
                "async function preload(baseModule, deps, importerUrl) {\n" +
                    "try {\n" +
                    "await warmPreloadResources((deps || []).map(dep => new URL(assetsURL(dep, importerUrl), importerUrl || import.meta.url).href));\n" +
                    "} catch (error) { return handlePreloadError(error); }\n",
            );
            if (modernHelper) {
                const [, link, handleSettle] = modernCssListenerMatch ?? [];
                return {
                    code:
                        'import { PageResourceError, warmPreloadResources } from "@/lib/module-preload";\n' +
                        transformed
                            .replace(modernCssError, 'rej(new PageResourceError(dep.href, "页面样式加载失败"))')
                            .replace(
                                modernCssListener,
                                (match) =>
                                    link && handleSettle
                                        ? `${link}.addEventListener("error", (event) => { delete seen[dep.href]; ${link}.remove(); ${handleSettle}(event); });`
                                        : match,
                            ),
                    map: null,
                };
            }
            if (!seenMatch || !cssLoadMatch || !cssErrorMatch) {
                throw new Error("Vite preload helper changed; update the resource preload adapter");
            }
            const [, dependency, seen] = seenMatch;
            const [, isCss, resolve, reject] = cssLoadMatch;
            const [, link] = cssErrorMatch;
            return {
                code:
                    'import { PageResourceError, warmPreloadResources } from "@/lib/module-preload";\n' +
                    transformed
                        // When two imports need the same CSS, both wait for it. A failed link can be recreated on retry.
                        .replace(seenCheck, `if (${dependency} in ${seen}) return ${seen}[${dependency}] === true ? undefined : ${seen}[${dependency}];`)
                        .replace(cssLoad, `if (${isCss}) return ${seen}[${dependency}] = new Promise((${resolve}, ${reject}) => {`)
                        .replace(cssError, `${link}.addEventListener("error", () => { delete ${seen}[${dependency}]; ${link}.remove(); ${reject}(new PageResourceError(${dependency}, "页面样式加载失败")); });`),
                map: null,
            };
        },
    };
}
