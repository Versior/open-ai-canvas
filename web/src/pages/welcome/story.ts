export const showcases = [
    {
        name: "account.welcome.showcases.video.name",
        image: "/welcome/stage-video-v2.webp",
        detail: "account.welcome.showcases.video.detail",
        href: "/video-replication",
        index: "01",
        position: "left",
    },
    {
        name: "account.welcome.showcases.studio.name",
        image: "/welcome/stage-studio-v2.webp",
        detail: "account.welcome.showcases.studio.detail",
        href: "/studio",
        index: "02",
        position: "center",
    },
    {
        name: "account.welcome.showcases.interior.name",
        image: "/welcome/stage-interior-v2.webp",
        detail: "account.welcome.showcases.interior.detail",
        href: "/interior",
        index: "03",
        position: "right",
    },
] as const;

export const extendedWorkshops = [
    {
        index: "04",
        nameKey: "account.welcome.showcases.canvas.name",
        detailKey: "account.welcome.showcases.canvas.detail",
        image: "/welcome/stage-canvas-v2.webp",
        href: "/canvas",
    },
    {
        index: "05",
        nameKey: "account.welcome.showcases.projects.name",
        detailKey: "account.welcome.showcases.projects.detail",
        image: "/welcome/stage-drama-v2.webp",
        href: "/projects",
    },
    {
        index: "06",
        fallbackName: "品牌包装视觉",
        fallbackDetail: "结构刀板展开、材质打样与商业成片渲染一次完成。",
        image: "/welcome/stage-packaging-v2.webp",
        href: "/packaging",
    },
] as const;

export const stageBeats = [
    {
        index: "01",
        cue: "入幕",
        titleKey: "account.welcome.chapters.story.title",
        description: "置入商品实拍、参考影片、空间图纸或一句灵感，聚光灯自动锁定画面结构与叙事主线。",
    },
    {
        index: "02",
        cue: "聚光",
        titleKey: "account.welcome.chapters.shots.title",
        description: "多模态视觉模型协同推演光影、材质、构图与版式，让每一帧都保有统一的美术馆质感。",
    },
    {
        index: "03",
        cue: "登场",
        titleKey: "account.welcome.chapters.canvas.title",
        description: "直接交付无缝长卷详情、电影级分镜成片、剪映工程与 3D 空间模型，灵感即刻登台。",
    },
] as const;
