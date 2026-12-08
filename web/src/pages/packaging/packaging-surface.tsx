import { ArrowRight } from "lucide-react";
import { defaultPackagingSurface, packagingRoleNames, packagingRoles, type PackagingDocument, type PackagingSurface } from "@/lib/packaging/types";
import { packagingSurface, packagingStudios } from "@/lib/packaging/surface";

export function PackagingSurfacePanel({ document, onChange, onViewChange, onNext }: { document: PackagingDocument; onChange: (surface: PackagingSurface) => void; onViewChange?: (view: Partial<PackagingDocument["view"]>) => void; onNext?: () => void }) {
    const surface = packagingSurface(document);
    const change = (patch: Partial<PackagingSurface>) => onChange({ ...surface, ...patch });
    return (
        <aside className="pkg-parameters">
            <section>
                <h3>纸张与覆膜</h3>
                <label>
                    纸纹质感
                    <select aria-label="预览纸纹" value={surface.paper} onChange={(e) => change({ paper: e.target.value as PackagingSurface["paper"] })}>
                        <option value="smooth">平滑白卡</option>
                        <option value="kraft">牛皮纤维</option>
                        <option value="linen">细纹特种纸</option>
                    </select>
                </label>
                <label>
                    表面覆膜
                    <select aria-label="预览覆膜" value={surface.film} onChange={(e) => change({ film: e.target.value as PackagingSurface["film"] })}>
                        <option value="none">无膜</option>
                        <option value="matte">哑膜</option>
                        <option value="gloss">亮膜</option>
                        <option value="soft">触感膜</option>
                    </select>
                </label>
            </section>
            <section>
                <h3>影棚与舞台</h3>
                <label>
                    布光影棚
                    <select aria-label="包装影棚" value={surface.studio} onChange={(e) => change({ studio: e.target.value as PackagingSurface["studio"] })}>
                        {Object.entries(packagingStudios).map(([id, studio]) => (
                            <option key={id} value={id}>
                                {studio.name}
                            </option>
                        ))}
                    </select>
                </label>
                {onViewChange ? (
                    <div className="pkg-fields">
                        <label>
                            展台背景
                            <select aria-label="展台背景" value={document.view.background} onChange={(e) => onViewChange({ background: e.target.value as PackagingDocument["view"]["background"] })}>
                                <option value="dark">深色展台</option>
                                <option value="light">浅灰影棚</option>
                                <option value="transparent">透明棋盘</option>
                            </select>
                        </label>
                        <label className="pkg-inline-check">
                            <input type="checkbox" checked={document.view.shadows} onChange={(e) => onViewChange({ shadows: e.target.checked })} />
                            接触阴影
                        </label>
                    </div>
                ) : null}
                <label>
                    检查模式
                    <select aria-label="包装工艺检查模式" value={surface.inspection} onChange={(e) => change({ inspection: e.target.value as PackagingSurface["inspection"] })}>
                        {packagingRoles.map((role) => (
                            <option key={role} value={role}>
                                {role === "artwork" ? "完整彩稿与工艺" : `${packagingRoleNames[role]}区域`}
                            </option>
                        ))}
                        <option value="checker">UV 棋盘 · 20 mm</option>
                    </select>
                </label>
                <label>
                    贴图精度
                    <select aria-label="包装预览精度" value={surface.quality} onChange={(e) => change({ quality: Number(e.target.value) as PackagingSurface["quality"] })}>
                        <option value={1024}>流畅 · 1024</option>
                        <option value={2048}>标准 · 2048</option>
                        <option value={4096}>细节 · 4096</option>
                    </select>
                </label>
            </section>
            <section>
                <h3>烫金与凹凸工艺</h3>
                <div className="pkg-fields">
                    <label>
                        烫金色
                        <input aria-label="烫金颜色" type="color" value={surface.foilColor} onChange={(e) => change({ foilColor: e.target.value })} />
                    </label>
                    <label>
                        烫银色
                        <input aria-label="烫银颜色" type="color" value={surface.silverColor} onChange={(e) => change({ silverColor: e.target.value })} />
                    </label>
                </div>
                <label>
                    凸凹预览深度 · {surface.depth.toFixed(2)} mm
                    <input aria-label="凸凹预览深度" type="range" min={0.05} max={1} step={0.05} value={surface.depth} onChange={(e) => change({ depth: Number(e.target.value) })} />
                </label>
                <button type="button" onClick={() => onChange({ ...defaultPackagingSurface })}>
                    重置材质外观
                </button>
            </section>
            {onNext ? (
                <section className="pkg-next-card">
                    <h3>生产与交付</h3>
                    <button type="button" className="pkg-primary" onClick={onNext}>
                        <span>下一步：预检与印刷交付</span>
                        <ArrowRight size={14} aria-hidden />
                    </button>
                </section>
            ) : null}
        </aside>
    );
}
