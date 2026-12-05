export const studioTools = /** @type {const} */ ({
    "studio-cutout": {
        title: "AI 抠图",
        searchAlias: "去除背景",
        group: "主体与图层",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "主体原图",
        detail: "保留主体和边缘，移除背景并交付透明 PNG",
        local: "本机前景分割",
        prompt: "从图1中精准抠出完整主体，保留原有轮廓、毛发/织物细小边缘、材质和颜色，不重设计主体，不加地面投影、文字或水印。彻底移除所有背景，输出具有真实 alpha 透明背景的 PNG，严禁绘制白底、纯色底或棋盘格。",
    },
    "product-variation": {
        title: "商品裂变",
        group: "电商",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "商品原图",
        detail: "保留同一商品，用不同构图、场景和布光生成候选图",
        local: "保真换底 ZIP",
        prompt: "以图1实拍商品为同一 SKU，生成一张全新的独立电商商品照。严格保持商品数量、版型、材质、图案和配色不变，大幅改变拍摄场景、镜头构图与布光氛围。不做拼图，严禁在画面中添加任何中英文文字、卖点标语、价格或水印。",
    },
    "print-extraction": {
        title: "印花提取",
        group: "图片精修",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "印花原图",
        detail: "提取整图或指定区域的印花，交付透明 PNG",
        local: "按底色去背",
        prompt: "只提取图1内的印花图案并将其展平为正视平面图形，彻底去除织物底布、褶皱阴影、人体、服装外轮廓与背景底色，忠实保留实际可见的图形、字形、颜色和清晰边缘，不补造缺失部分。输出具有真实透明背景的 PNG，严禁绘制白底、棋盘格、投影或新文字。",
    },
    "studio-expand": {
        title: "智能扩图",
        group: "图片精修",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "画面原图",
        detail: "图片模型延展构图与画外场景",
        local: "原像素延展",
        prompt: "以图1为原始画面向四周大幅扩展取景（明显拉远镜头，将原图主体自然缩小并完整居中置于更广阔的画幅中），围绕原图四周无缝续接自然的画外空间、透视、光线与地面/背景纹理。严格保留原图主体外观与比例，不复制主体、不做镜像边框，不添加文字或水印。",
    },
    "studio-detail": {
        title: "服装工艺细节",
        group: "电商",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "服装原图",
        detail: "用图片模型生成服装工艺特写",
        local: "原图取样",
        prompt: "根据图1服装拍摄一张极近微距电商工艺特写照（macro close-up），局部织纹、针脚、领口、袖口或印花细节充满整个画面，采用浅景深与侧向柔光突出真实布料肌理与走线质感，严禁展示整件服装全貌。忠实还原图1可见的材质、配色与花纹，不虚构工法、吊牌或标签；严禁出现任何中英文文字、说明标注、放大镜圆框或分格拼版。",
    },
    "studio-lineart": {
        title: "AI 线稿",
        group: "图片精修",
        mode: "model",
        min: 1,
        max: 1,
        source: "参考原图",
        detail: "以原图为参考，生成白底黑线的轮廓或结构线稿",
        prompt: "将图1彻底转换为一幅纯白背景（#FFFFFF）上的纯黑干净服装/商品结构线稿：严格保持原有比例、朝向和结构，用清晰的粗细黑线区分外轮廓、裁片接缝、口袋、门襟与自然褶皱。彻底去除所有摄影色彩、背景、阴影渐变、灰阶底纹与材质填色；严禁出现任何中英文文字、尺寸数字、箭头或制版标注。",
    },
    "studio-psd": { title: "PSD 拆分", searchAlias: "AI 图层拆分", group: "主体与图层", mode: "layers", min: 1, max: 1, source: "待拆原图", detail: "用图片模型拆出背景和前景，导出可分别编辑的像素层" },
    "studio-flatlay": {
        title: "服装平铺生成",
        group: "电商",
        mode: "model",
        min: 1,
        max: 1,
        source: "服装实拍",
        detail: "将上身或挂拍服装整理为俯拍平铺图",
        prompt: "将图1的服装转换为一张严格的 90° 垂直正上方俯拍平铺电商白底照（top-down flat lay），彻底去除人物、模特肢体、衣架、夹子和穿搭配件；将衣身、领口、双袖与下摆自然平整舒展地居中摆放在干净纯白背景上，忠实还原真实裁片、图案、花纹和配色，不补造看不到的商标，严禁添加任何文字或水印。",
    },
    "studio-try-on": {
        title: "虚拟试穿",
        group: "模特",
        mode: "model",
        min: 2,
        max: 2,
        source: "试穿人物",
        detail: "人物原图 + 指定服装，生成上身效果",
        prompt: "图1是试穿者，图2是指定服装，只给图1的人物完整穿上图2的服装；严格保留图1人物的身份五官、发型、姿态、肤色和原始背景，精准还原图2服装的版型、领袖结构、图案与颜色，自然呈现肢体遮挡与布料垂坠褶皱。仅做真实上身展示，严禁添加任何文字、尺码标注或水印。",
    },
    "studio-on-model": {
        title: "平铺转模特",
        group: "模特",
        mode: "model",
        min: 1,
        max: 3,
        source: "服装平铺图",
        detail: "用平铺服装出上身图，可指定模特与姿势",
        prompt: "将图1的平铺服装彻底脱离平铺状态，生成一位虚构成年真人模特自然穿着这件服装的真实商业棚拍上身照（全身或大半身立体穿着效果，绝非平铺图）。不模仿公众人物。精准还原图1服装的版型轮廓、面料质感、色彩、袖长与胸前图案位置，严禁添加任何文字或水印。",
    },
    "studio-outfit": {
        title: "多单品搭配融合",
        group: "电商",
        mode: "model",
        min: 2,
        max: 6,
        source: "搭配单品",
        detail: "2–6 件单品，一套搭配，一张商品图",
        prompt: "每张输入都是一件不同的单品。将所有输入单品各使用一次，按真实的上下衣/鞋包穿搭比例组合成一整套协调的完整搭配俯拍陈列照。只输出一张完整连贯的商品图，绝不分栏、分格、拼贴或分别出图，不添加未提供的配饰，严禁添加任何中英文文字或水印。",
    },
    "studio-scene": {
        title: "场景替换",
        group: "电商",
        mode: "hybrid",
        min: 1,
        max: 2,
        source: "商品原图",
        detail: "描述新场景，或给一张场景参考，让模型匹配透视和光影",
        local: "按底图合成",
        prompt: "将图1的商品完整提取并自然置入全新的拍摄场景中，彻底替换掉图1原有的纯白底或旧背景（不得保留原背景）。严格保持图1商品的轮廓、比例、颜色、图案、件数与细节不变，根据新环境生成真实的透视关系、环境色温反射与接触阴影，严禁添加任何文字、价格或水印。",
    },
    "studio-retouch": {
        title: "商品精修",
        group: "图片精修",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "商品原图",
        detail: "生成棚拍精修候选，保留商品版型、印字与材质",
        local: "像素校正",
        prompt: "以图1商品为唯一原件进行商业级棚拍精修：去除多余褶皱、灰尘污渍、杂乱高光与偏色，优化均匀柔光布光、立体层次和清晰面料质感，让背景干净整洁。严格保持原 SKU、轮廓、图案、印字、配色与正常纹理不变，严禁添加任何文字、标语或水印。",
    },
    "studio-hero": {
        title: "卖点主图",
        group: "电商",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "商品原图",
        detail: "AI 自动识图提炼卖点并完成商业海报级排版设计",
        local: "精确排字",
        prompt: [
            "为电商平台制作商品主图成品海报（由图片模型看图1商品实拍，自行分析商品真实卖点、设计商业美术视觉、摄影光影、字体版式与视觉特效，一次完成最终设计成品，绝不是只交白底摆拍照片或给原图加白边框贴黑字条）。",
            "【商品真值与重新取景】图1是商品外观唯一依据，100% 保持商品形色、版型轮廓、面料肌理、图案花纹、工艺细节与原有印字不变；彻底摆脱图1原有的白底平铺或普通素材摆位，围绕商品调性重新构建契合品类的高级商业场景或层次感棚拍氛围，面料与材质用柔和侧光/轮廓光打出立体纹理和空间景深，实物靠真实接触面或自然陈列承重。",
            "【主视觉美术与商业排版设计（对齐电商生图台标准）】先选定一个能吸引停留的主视觉构成钩子：例如杂志感不对称图文穿插、字形与商品轮廓呼应、完整主体与柔和场景纵深的尺度差，坚决拒绝死板单调的「白底框＋底部黑字条」或「顶部两个大字＋居中平铺」。将主标题按语义拆出核心视觉词与辅助支持词，建立清晰的字号尺度差、字重对比、对齐轴线与留白呼吸感，配合克制的微标签、纤细分隔线或呼应商品色板的低饱和强调色；字块与摄影边界共同构图，深底浅字/浅底深字保证高对比，缩到手机缩略图依然一眼清晰可读，文字绝不遮挡商品核心识别部位。",
            "【真实卖点原则】仅提炼图1肉眼可见的真实品类、材质、图案、剪裁与工艺亮点，不写「品质之选/一眼心动」等空洞套话，严禁编造虚假价格、折扣数字、权威认证或不存在的品牌商标。",
        ].join("\n"),
    },
    "studio-mesh": {
        title: "平铺转3D",
        group: "交付",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "正面平铺图",
        detail: "用图片模型生成商品立体效果图",
        local: "导出薄壳 GLB",
        prompt: "彻底脱离2D俯拍平铺形态，将图1的平铺商品重构为一件具有真实三维体积感与空间厚度的3D立体棚拍效果图。立体撑起胸肩廓形、圆润袖筒与下摆弧度，呈现领口内衬纵深、自然立体垂坠褶皱与柔和三维受光阴影；严格保留图1原有图案、花纹、材质和配色，不添加人物、衣架或无关配件，严禁输出扁平俯拍平铺图，不添加文字或水印。只输出一幅图片。",
    },
    "studio-angles": {
        title: "多角度商品摄影",
        group: "电商",
        mode: "model",
        min: 1,
        max: 1,
        source: "商品原图",
        detail: "一个角度一张图；未拍到的面是模型推测",
        prompt: "以图1中的同一件商品作为拍摄对象，在一致的商业棚拍灯光与干净背景中，严格按照下方指定的相机机位旋转角度重新拍摄单幅电商照片。严格保持商品的款式、比例、材质、配色与件数一致；不可见面自然延续原有面料与剪裁，不添加多余标签、接口、装饰或文字水印，严禁拼图。",
    },
    "studio-recast": {
        title: "模特替换",
        group: "模特",
        mode: "model",
        min: 2,
        max: 2,
        source: "原始穿搭照",
        detail: "更换展示人物，保留服装、机位与构图",
        prompt: "图1提供原始穿搭、服装、姿势、构图与场景；图2是获授权的新展示模特，只引用其人物外貌特征。用图2的新模特重新展示图1的同一套服装与动作，严格保留图1的服饰细节、机位和环境，勿引入图2的服装、姿势或背景，严禁添加文字或水印。",
    },
    "studio-face-swap": {
        title: "换脸",
        group: "模特",
        mode: "model",
        min: 2,
        max: 2,
        source: "目标人物照",
        detail: "将授权参考脸用于目标照，不替换整位模特；脸外像素不保证不变",
        prompt: "图1是目标人物照，图2是已获授权的人脸参考。只将图2的面部五官身份精准融合到图1人物脸部，自然匹配原头部朝向、表情、肤色与环境光线。严格沿用图1的身体、发型、衣着、姿势和背景，不采用图2的服饰、发型或构图，严禁添加文字或水印。",
    },
});

export function defaultStudioExecution(tool, choice = "model") {
    return tool.mode === "file" || (tool.mode === "hybrid" && choice === "local") ? "local" : "model";
}

export function studioNodeExecution(kind, metadata) {
    const tool = studioTools[kind];
    return tool ? defaultStudioExecution(tool, metadata?.batchTable?.studioOptions?.execution) : "model";
}

export const studioViews = { front: "正面", threeQuarter: "斜前方 45°", side: "侧面", back: "背面", overhead: "俯拍" };

const studioViewDirections = {
    front: "平视正前方机位，完整正面展示商品对称结构与正面细节。",
    threeQuarter: "将商品水平旋转约 45° 的四分之三斜侧视角，清晰呈现立体纵深、侧面厚度与正面主视觉。",
    side: "将商品旋转 90° 的纯正侧面轮廓视角，清晰展示侧面剪裁厚度、袖侧/侧边轮廓线条，而非正面视图。",
    back: "将商品水平旋转 180° 的纯正背面视图，展示后背剪裁、后领与背部面料质感，严禁继续展示正面图案。",
    overhead: "从商品正上方约 60°–90° 向下俯拍的高机位视角，呈现顶部轮廓与整体摆放比例。",
};

export const studioHeroLanguages = {
    "zh-CN": "简体中文",
    "en-US": "英文（出海）",
    "ja-JP": "日文",
    none: "纯图无字（留白排字）",
};

const studioHeroLanguageRules = {
    "zh-CN": "文字语言硬性要求：画面中出现的所有标题、标签与排版文字必须 100% 使用规范清晰的简体中文，严禁出现任何英文单词、英文字母标语、乱码或未提供的英文副标题。",
    "en-US": "文字语言硬性要求：画面中出现的所有标题与卖点文字必须使用简洁地道的英文电商排版，严禁混入中文或乱码。",
    "ja-JP": "文字语言硬性要求：画面中出现的所有标题与卖点文字必须使用自然清晰的日文电商排版，严禁混入无关语种或乱码。",
    none: "文字硬性要求：画面中严禁绘制任何文字、字母、数字、标签框或图标，仅在主体上方或侧边预留干净的商业海报排字留白区。",
};

export const studioHeroPlatforms = {
    general: "通用电商",
    taobao: "淘宝 / 天猫",
    douyin: "抖音商城",
    xiaohongshu: "小红书种草",
    jd: "京东品质",
    amazon: "亚马逊 / 海外",
};

const studioHeroPlatformRules = {
    general: "平台风格：通用商业电商高转化主图，主体突出、光影精致、信息层级克制清晰。",
    taobao: "平台风格：淘宝/天猫高点击率电商首图风格，商品主体饱满清晰占视觉中心，标题与简短卖点整齐排布在顶部或底部留白处，绝不遮挡商品。",
    douyin: "平台风格：抖音商城商品卡主图风格，视觉冲击力强、氛围感浓郁，大字标题醒目有力，一眼抓住核心卖点。",
    xiaohongshu: "平台风格：小红书高审美种草封面风格，自然生活化光线与高级杂志感排版，构图松弛有质感，避免廉价促销感。",
    jd: "平台风格：京东品质电商主图风格，干净利落的棚拍光影与工整克制的排版，突出材质工艺与信任感。",
    amazon: "平台风格：亚马逊/海外独立站主视觉风格，极简大气、主体高清锐利、留白充足克制，不堆砌花哨贴纸。",
};

export const studioMeshStyles = {
    ghost: "隐形假模 3D 立体",
    threeQuarter: "斜 45° 立体展示",
    render: "3D 渲染悬浮质感",
};

const studioMeshStyleRules = {
    ghost: "3D 呈现形态：采用专业电商隐形假模（ghost mannequin / 3D hollow form）立体重构，将图1平铺服装立体撑起成穿在隐形人体上的饱满三维轮廓，相机略微偏侧 15°–25° 拍摄，清晰展现领口内衬空间深度、饱满胸肩弧度、立体圆润袖筒与下摆立体悬垂，干净浅灰/纯白商业棚拍背景与自然立体阴影。严禁保持扁平俯拍平铺。",
    threeQuarter: "3D 呈现形态：将图1平铺商品旋转至约 45° 的四分之三立体斜侧角，完整立体撑起服装/商品的前后厚度与立体空间感，通过清晰透视、侧向主光与轮廓光突出三维体积，严禁输出正面平面平铺图。",
    render: "3D 呈现形态：将图1平铺商品重构为高精度 3D CG 立体布料渲染效果图，立体悬浮微斜角展示，展现真实的物理级立体褶皱、三维厚度、轮廓高光与细腻环境光遮蔽（AO），干净纯净棚拍浅色背景，严禁输出 2D 平铺图。",
};

const studioHeroShotVariants = [
    "时尚杂志式不对称构图：商品立体展示占据主视觉重心，字块沿自然留白与摄影边界排布，主副标题层次分明、光影柔和有空气感。",
    "满版氛围角落题签构图：结合契合商品气质的真实生活/精致棚拍光影场景，商品主体饱满立体，左上或右上自然负空间排布高级感题签与核心卖点。",
    "品牌大片层次构图：采用呼应商品色板的质感渐变与柔和侧逆光，将主标题大字与商品轮廓巧妙形成前后景层次呼应，克制呈现2个核心卖点标签。",
    "框景与材质细节呼应构图：突出商品真实织纹/材质工艺的立体光影与高级留白排版，信息层级利落高级、具备一线品牌旗舰店视觉调性。",
];

const studioMultiShotVariants = ["主推经典商业构图，主体居中突出，柔和均匀主光。", "微侧立体角度构图，增强空间景深与侧向轮廓光。", "精致氛围场景或质感层次构图，光影过渡柔和高级。", "特写与整体兼顾的构图变化，突出商品核心卖点与材质。"];

/** @param {import('./commerce-studio').StudioModel} kind @param {string[]} ids @param {import('./commerce-studio').StudioOptions} options */
export function studioImageRows(kind, ids, options) {
    const count = options.count ?? 1;
    if (!Number.isInteger(count) || count < 1 || count > 15 || (kind === "studio-outfit" && count !== 1)) throw Error("不支持此出图张数");
    const views = options.views ?? ["front", "threeQuarter", "side"];
    if (kind === "studio-angles" && (!views.length || new Set(views).size !== views.length || views.some((v) => !Object.hasOwn(studioViews, v)))) throw Error("请选择不重复的拍摄角度");
    const heroLanguage = options.heroLanguage && Object.hasOwn(studioHeroLanguages, options.heroLanguage) ? options.heroLanguage : "zh-CN";
    const heroPlatform = options.heroPlatform && Object.hasOwn(studioHeroPlatforms, options.heroPlatform) ? options.heroPlatform : "general";
    const meshStyle = options.meshStyle && Object.hasOwn(studioMeshStyles, options.meshStyle) ? options.meshStyle : "ghost";
    const variationShots = ["简洁商业棚拍，留白构图，柔光干净背景", "真实生活使用场景，自然侧光与环境景深", "精致材质近景视角，突出工艺质感与纹理", "高端陈列展示构图，丰富空间光影层次"];
    const shots =
        kind === "studio-angles"
            ? views.map((v) => `${studioViews[v]}。${studioViewDirections[v]}`)
            : Array.from({ length: count }, (_, i) =>
                  kind === "product-variation"
                      ? variationShots[i % variationShots.length]
                      : kind === "studio-hero"
                        ? studioHeroShotVariants[i % studioHeroShotVariants.length]
                        : count > 1
                          ? `方案 ${i + 1}（${studioMultiShotVariants[i % studioMultiShotVariants.length]}）`
                          : "",
              );
    const basePrompt =
        kind === "studio-on-model" && ids.length > 1
            ? [
                  "将图1的平铺服装彻底脱离平铺形态，真实立体地穿在展示模特身上，精准还原服装版型、印花和颜色，自然合身垂坠，严禁添加文字或水印。",
                  ids[1] !== options.poseId ? "图2指定展示人物，只参考其人物外貌与体型，不采用其原服装。" : "使用虚构成年真人模特。",
                  options.poseId && `图${ids.length}只参考身体动作姿势，不使用其人物长相、衣物或背景。`,
              ]
                  .filter(Boolean)
                  .join("")
            : studioTools[kind].prompt + (kind === "studio-scene" && ids.length === 2 ? "图2仅作为新场景环境、透视与光影参考，严禁复制图2中的原有商品或杂物。" : "");
    const extraDirectives = [];
    if (kind === "studio-hero") {
        extraDirectives.push(studioHeroPlatformRules[heroPlatform]);
        extraDirectives.push(studioHeroLanguageRules[heroLanguage]);
    }
    if (kind === "studio-mesh") {
        extraDirectives.push(studioMeshStyleRules[meshStyle]);
    }
    const brief = options.brief?.trim();
    const formattedBrief = brief
        ? kind === "studio-hero"
            ? heroLanguage === "none"
                ? `画面氛围与视觉参考方向（仅用于构图与风格，不要将文字画入图内）：${brief}`
                : `【卖点线索参考】「${brief}」。请由图片模型直接结合图1实拍，把上述线索与商品真实可见特征重新拆解、凝练为主副标题层级与极简可视化卖点标签，融入海报级商业美术与排版构图；切忌把整段原话做成底部黑字条死板拼贴。`
            : kind === "studio-detail"
              ? `重点特写部位：${brief}`
              : kind === "studio-scene"
                ? `目标新场景描述：${brief}`
                : kind === "studio-lineart"
                  ? `线稿细节要求：${brief}`
                  : kind === "studio-expand"
                    ? `画外延展方向与环境描述：${brief}`
                    : `补充要求：${brief}`
        : kind === "studio-hero" && heroLanguage !== "none"
          ? "用户未指定具体文案：请直接识别图1商品的外观、材质、图案与风格亮点，自主构思最契合的高级感主标题和 2–3 条真实可见的精炼卖点标签完成海报设计排版。"
          : "";
    return shots.map((shot, i) => ({
        id: `${kind}:${i + 1}`,
        enabled: true,
        inputNodeIds: [...ids],
        prompt: [basePrompt, ...extraDirectives, shot ? `${kind === "studio-angles" ? "机位" : "画面"}：${shot}` : "", formattedBrief].filter(Boolean).join("\n"),
    }));
}

export const requiresTransparentPng = (kind) => kind === "studio-cutout" || kind === "print-extraction";

/** @param {string} kind @param {{inputNodeIds: string[]}[]} rows */
export function batchImageNeeds(kind, rows) {
    const referenceCounts = rows.map((row) => row.inputNodeIds.filter(Boolean).length);
    return { references: referenceCounts.reduce((max, count) => Math.max(max, count), 0), referenceCounts, transparent: requiresTransparentPng(kind) };
}

/** @param {number[]} counts @param {(input: import('../model-selection').ModelInputSummary) => import('../../services/api/logical-models').ModelQuoteRequest | undefined} makeRequest */
export function batchImageQuotePlan(counts, makeRequest) {
    const groups = new Map();
    for (const n of counts) groups.set(n, (groups.get(n) ?? 0) + 1);
    const plan = [];
    for (const [imageCount, rows] of groups) {
        const request = makeRequest({ textCount: 0, imageCount, videoCount: 0, audioCount: 0, characterCount: 0 });
        if (!request) return;
        plan.push({ request, rows });
    }
    return plan.length ? plan : undefined;
}

/** @param {NonNullable<ReturnType<typeof batchImageQuotePlan>>} plan @param {typeof import('../../services/api/logical-models').quoteModel} quote @param {AbortSignal} signal */
export async function batchImageQuoteTotal(plan, quote, signal) {
    const amounts = await Promise.all(
        plan.map(async ({ request, rows }) => {
            const {
                quote: { amountMicrocredits },
            } = await quote(request, signal);
            if (!Number.isSafeInteger(amountMicrocredits) || amountMicrocredits < 0) throw Error("无有效报价");
            return rows * amountMicrocredits;
        }),
    );
    const total = amounts.reduce((sum, amount) => sum + amount, 0);
    if (!Number.isSafeInteger(total)) throw Error("无有效报价");
    return total;
}

/** @template {{ transparentBackground: string }} T @param {T} settings @param {string} model @param {boolean} transparent */
export function batchImageSettings(settings, model, transparent, preserveCount = false) {
    return { ...settings, model, imageModel: model, count: preserveCount ? String(Math.max(1, Math.floor(Number(settings.count)) || 1)) : "1", transparentBackground: transparent ? "true" : settings.transparentBackground };
}

/** Only these public form values may enter the persistent queue, never the channel configuration. */
export function freezeStudioSettings({ model, imageModel, size, imageResolution, imageParameters = "{}", quality, transparentBackground, count }, allowMultiple = false) {
    const outputCount = Number(count);
    if (
        !model ||
        model !== imageModel ||
        !Number.isInteger(outputCount) ||
        outputCount < 1 ||
        outputCount > 15 ||
        (!allowMultiple && outputCount !== 1) ||
        ![size, imageResolution, imageParameters, quality].every((v) => typeof v === "string") ||
        !["true", "false"].includes(transparentBackground)
    )
        throw Error("图片订单参数不完整，请重新确认型号、画幅和画质");
    return { model, imageModel, size, imageResolution, imageParameters, quality, transparentBackground, count };
}

export function studioOrderKind(output, source) {
    const m = output?.metadata;
    if (output?.type !== "image" || !m?.batchRowId) return;
    const kind = m.batchRowId.split(":")[0];
    if (Object.hasOwn(studioTools, kind) || ["multi-model", "pose-variation", "action-variation"].includes(kind)) return kind;
    if (source?.type === "product-detail-page" || (m.batchOperation === "product" && /^detail-\d+$/.test(kind))) return "product-detail-page";
    if (source && (Object.hasOwn(studioTools, source.type) || ["multi-model", "pose-variation", "action-variation"].includes(source.type))) return source.type;
}

/** A result card never reconstructs a paid studio order from its display image or nearby nodes. */
export function studioRetryRoute(output, source, task, receipt) {
    if (!studioOrderKind(output, source)) return;
    if (!task?.id || task.id !== output.metadata.taskId || task.status === "cancelled") return "review";
    if (["queued", "running", "succeeded"].includes(task.status) || (task.status === "failed" && task.canRecoverMedia === true)) return "restore";
    if (task.status !== "failed" || task.mediaStage || task.errorCode === "provider_submission_unknown" || task.stage === "submission_unknown") return "review";
    const bill = task.billing;
    const noCharge =
        (bill?.status === "settled" && bill.chargedMicrocredits === 0) || (bill?.status === "refunded" && Number.isSafeInteger(bill.reservedMicrocredits) && bill.reservedMicrocredits >= 0 && bill.refundedMicrocredits === bill.reservedMicrocredits);
    return source && noCharge && receipt?.state === "retry" ? "requeue" : "review";
}

/** Validate again after asynchronous reads/uploads. Reading a captured graph here would miss disconnects. */
/** @param {any} output @param {() => { nodes: any[], connections: any[] }} graph @param {any[]} refs @param {any} config @param {{ studioSettings?: {model: string}, studioModel?: string, printInput?: import('./commerce-studio').PrintInput }} [snapshot] @param {Function} [draftCurrent] */
export function bindStudioOrder(output, graph, refs, config, snapshot, draftCurrent) {
    const sourceId = output?.metadata?.batchSourceNodeId;
    const rowId = output?.metadata?.batchRowId;
    const kind = studioOrderKind(
        output,
        graph().nodes.find((n) => n.id === sourceId),
    );
    const selectedModel = snapshot?.studioSettings?.model ?? snapshot?.studioModel;
    if (!kind && !selectedModel) return;
    const check = () => {
        const { nodes, connections } = graph();
        const tool = nodes.find((n) => n.id === sourceId),
            current = nodes.find((n) => n.id === output.id),
            m = current?.metadata;
        const table = tool?.metadata?.batchTable,
            row = table?.rows.find((r) => r.id === rowId);
        if (!kind || tool?.type !== kind || tool.metadata?.locked || !row?.enabled || row.outputNodeId !== output.id || current?.type !== "image" || m?.locked || m?.batchSourceNodeId !== sourceId || m?.batchRowId !== rowId)
            throw Error("功能节点、草稿或结果连接已变化，请回到原节点核对");
        const supportsMultipleOutputs = ["multi-model", "pose-variation", "action-variation"].includes(kind);
        if (
            config.taskWorkflowProvider !== "model" ||
            (m.workflowProvider && m.workflowProvider !== "model") ||
            (!supportsMultipleOutputs && config.count !== "1") ||
            !config.model ||
            m.model !== config.model ||
            (snapshot && selectedModel !== config.model)
        )
            throw Error("结果型号与已确认的图片订单不一致，未提交任务");
        if ((m.count != null && String(m.count) !== config.count) || ["size", "quality", "imageResolution", "imageParameters", "transparentBackground"].some((key) => config[key] !== undefined && m[key] !== config[key]))
            throw Error("结果参数已变化，请重新确认图片订单");
        const bindings = table.studioInputs ?? table.poseInputs ?? table.multiModel?.confirmedInputs ?? (kind === "product-detail-page" ? [{ id: row.inputNodeIds[0], storageKey: table.detailSourceKey }] : []);
        const incoming = connections.filter((e) => e.toNodeId === tool.id),
            wires = connections.filter((e) => e.toNodeId === output.id);
        const versions = new Map(bindings.map((b) => [b.id, b.storageKey]));
        if (
            !bindings.length ||
            incoming.length !== bindings.length ||
            !bindings.every((b) => {
                const n = nodes.find((n) => n.id === b.id);
                return b.storageKey && n?.type === "image" && n.metadata?.workflowKind !== "character" && n.metadata?.storageKey === b.storageKey && incoming.some((e) => e.fromNodeId === b.id && e.relation !== "batch-output");
            }) ||
            (draftCurrent && !draftCurrent(tool, nodes, connections))
        )
            throw Error("功能节点的原图已断开、换版或草稿已变化");
        const ids = row.inputNodeIds;
        if (
            !ids.length ||
            refs.length !== ids.length ||
            wires.length !== ids.length + 1 ||
            !wires.some((e) => e.fromNodeId === sourceId && e.relation === "batch-output") ||
            !refs.every((r, i) => r.id === ids[i] && r.storageKey && r.storageKey === versions.get(r.id) && wires.some((e) => e.fromNodeId === r.id && e.relation !== "batch-output"))
        )
            throw Error("结果参考图与已确认的原件或图序不一致");
        return printOrderBinding(current, nodes, connections, refs, snapshot);
    };
    const print = check();
    return { kind, print, check };
}

export function currentPrintCrop(settings, id, storageKey) {
    if (settings === undefined) return undefined;
    if (!storageKey || settings?.source !== `${id}:${storageKey}`) throw Error("印花选区的原件已变化，请重新框选或明确使用整图");
    const c = settings.crop;
    if (!c || ![c.x, c.y, c.width, c.height].every(Number.isFinite) || c.x < 0 || c.y < 0 || c.width <= 0 || c.height <= 0 || c.x + c.width > 1 + 1e-9 || c.y + c.height > 1 + 1e-9) throw Error("印花选区无效，请重新框选");
    return c.x === 0 && c.y === 0 && c.width === 1 && c.height === 1 ? undefined : c;
}

/** @param {import('../../types/canvas').CanvasNodeData | undefined} input @param {import('./commerce-studio').PrintRegion} [region] @returns {import('./commerce-studio').PrintInput} */
export function freezePrintInput(input, region) {
    const storageKey = input?.metadata?.storageKey;
    if (!input?.id || !storageKey) throw Error("印花原件未保存");
    const crop = currentPrintCrop(region, input.id, storageKey);
    return { id: input.id, storageKey, ...(crop && { crop: { ...crop } }) };
}

export function checkPrintInput(bound, refs, inputs) {
    const ref = refs[0],
        input = inputs[0];
    if (!bound?.id || !bound.storageKey || refs.length !== 1 || inputs.length !== 1 || ref?.id !== bound.id || ref.storageKey !== bound.storageKey || input?.id !== bound.id || input.metadata?.storageKey !== bound.storageKey)
        throw Error("印花原件已断开或换版，请重新保存草稿");
    return ref;
}

function samePrintInput(a, b) {
    return a && b && a.id === b.id && a.storageKey === b.storageKey && (a.crop === b.crop || (a.crop && b.crop && ["x", "y", "width", "height"].every((k) => a.crop[k] === b.crop[k])));
}

/** Validate the *result* node against both incoming wires and the tool's own live input; queued context alone is not proof that either wire still exists. */
export function printOrderBinding(output, nodes, edges, refs, snapshot) {
    const m = output?.metadata;
    if (!m?.printInput && !snapshot?.printInput && !m?.batchRowId?.startsWith("print-extraction:")) return;
    const tool = nodes.find((n) => n.id === m?.batchSourceNodeId);
    const bound = m?.printInput;
    if (!bound || tool?.type !== "print-extraction" || tool.metadata?.locked || (snapshot && !samePrintInput(bound, snapshot.printInput)) || !tool.metadata?.batchTable?.rows.some((row) => row.id === m.batchRowId && row.outputNodeId === output.id))
        throw Error("印花草稿或入队范围已失效，请从印花节点重新生成");
    const inputEdges = edges.filter((e) => e.toNodeId === tool.id);
    const wires = edges.filter((e) => e.toNodeId === output.id);
    if (inputEdges.length !== 1 || wires.length !== 2 || !wires.some((e) => e.fromNodeId === tool.id && e.relation === "batch-output") || !wires.some((e) => e.fromNodeId === bound.id && e.relation !== "batch-output"))
        throw Error("印花原件或结果连线已变化");
    const input = nodes.find((n) => n.id === inputEdges[0].fromNodeId);
    checkPrintInput(bound, refs, input?.type === "image" && input.metadata?.workflowKind !== "character" ? [input] : []);
    if (!samePrintInput(bound, freezePrintInput(input, tool.metadata.batchTable.studioOptions?.printRegion))) throw Error("印花范围已变化，请重新保存草稿");
    return bound;
}

/** Rebuild the reference, never spread the original locator onto the cropped upload. */
export async function printModelReferences(selection, refs, readOriginal, cropPixels) {
    if (!selection) return refs;
    const [ref] = refs;
    if (refs.length !== 1 || !ref.storageKey || selection.source !== `${ref.id}:${ref.storageKey}`) throw Error("印花选区的原件已变化，请重新保存草稿");
    const crop = currentPrintCrop(selection, ref.id, ref.storageKey);
    if (!crop) return refs;
    const source = await readOriginal({ metadata: { storageKey: ref.storageKey } });
    try {
        const dataUrl = await cropPixels(source.url, crop);
        return [{ id: ref.id, name: "print-region.png", type: "image/png", dataUrl }];
    } finally {
        source.release();
    }
}
