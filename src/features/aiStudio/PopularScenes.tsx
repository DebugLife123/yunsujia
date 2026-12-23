import rough from './media/scene-rough.webp';
import renovation from './media/scene-renovation.webp';
import empty from './media/scene-empty.webp';
import plan from './media/scene-plan.webp';

const scenes = [
  {
    title: '现场毛坯渲染',
    photo: rough,
    caption: '从水泥墙面到完整的空间方案。',
    prompt: '我想给现场毛坯房做装修效果图。保留原有门窗、层高和空间结构，先确定地面、墙面和家具的搭配。',
  },
  {
    title: '室内旧房改造',
    photo: renovation,
    caption: '重新安排旧居的动线、采光与收纳。',
    prompt: '我想翻新一套旧房。请在保留原有承重结构的前提下，改善采光、储物和日常动线。',
  },
  {
    title: '精装空房照片',
    photo: empty,
    caption: '保留既有硬装，为空房搭配软装。',
    prompt: '我想给精装空房搭配软装。保留现有地板和墙面，规划家具尺寸、灯光和窗帘配色。',
  },
  {
    title: '户型平面渲染',
    photo: plan,
    caption: '从俯视角查看房间布局与材质。',
    prompt: '我想把户型平面图做成俯视效果图。保持房间位置和门窗关系，表现家具布局、地面材质与空间分区。',
  },
];

export function PopularScenes({ fill }: { fill: (text: string) => void }) {
  return (
    <section className="ais-popular" aria-labelledby="ais-popular-title">
      <h2 id="ais-popular-title">热门场景</h2>
      <div className="ais-scene-grid">
        {scenes.map((scene) => (
          <button className="ais-scene" type="button" key={scene.title} onClick={() => fill(scene.prompt)}>
            <img src={scene.photo} alt="" />
            <span>
              <strong>{scene.title}</strong>
              <small>{scene.caption}</small>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
