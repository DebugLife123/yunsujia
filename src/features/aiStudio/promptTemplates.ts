import daylight from './media/daylight.webp';
import cream from './media/cream.webp';
import kitchen from './media/kitchen.webp';
import reading from './media/reading.webp';
import sceneRenovation from './media/scene-renovation.webp';
import nordic from './media/nordic.webp';
import lounge from './media/lounge.webp';
import walnut from './media/walnut.webp';
import scenePlan from './media/scene-plan.webp';
import sceneRough from './media/scene-rough.webp';

export type PromptTemplate = {
  category: string;
  name: string;
  prompt: string;
  preview: string;
};

const builtInImages = { daylight, cream, kitchen, reading, nordic, lounge, walnut,
  'scene-renovation': sceneRenovation, 'scene-plan': scenePlan, 'scene-rough': sceneRough };

export function resolveTemplateImage(url: string) {
  const legacy = /^\/src\/features\/aiStudio\/media\/([\w-]+)\.webp$/.exec(url);
  if (!legacy || !Object.hasOwn(builtInImages, legacy[1])) return url;
  return builtInImages[legacy[1] as keyof typeof builtInImages];
}

export const templates: PromptTemplate[] = [
  { category: '空间设计', name: '原木客厅', prompt: '以自然原木风格设计客厅，使用浅橡木、棉麻和暖白墙面。参考图若为现状客厅，保留原有墙体、门窗、开间与采光方向，只调整饰面、家具及软装。确保沙发至阳台的通道连续无遮挡，家具尺寸与房间比例相符。有现状参考图时沿用原机位、方向和画幅。无现状参考图时可从入户朝窗取景。输出一张写实效果图，暖白仅用于改造墙面的饰面，保留参考图的白平衡、曝光和环境光。禁止新增门窗或扩大空间。', preview: daylight },
  { category: '空间设计', name: '奶油风卧室', prompt: '以奶油风设计卧室，奶油白和米白仅用于床品、窗帘和需要改动的饰面。采用低矮软包床，床头间接照明只作用于床头附近。使用参考图时，保留原图整体色温、白平衡和环境光。参考图若为现状卧室，保留原墙体、门窗、开间与采光方向。衣柜沿现有墙面布置，柜门开启不挡通道，床两侧均留出上下床空间。输出一张写实效果图，避免扩大房间、移动门窗或通过广角夸大面积。', preview: '/ai-studio/templates/cream-bedroom.webp' },
  { category: '空间设计', name: '开放式厨房', prompt: '在现有厨房和餐厅边界内设计现代简约开放式厨房。参考图若为现状，保持墙体、门窗、管井及已明确的给排水位置，禁止默认拆墙或移动湿区。沿取菜、清洗、备餐、烹饪的顺序安排台面，半岛不挡通道和开门。输出一张写实效果图，清楚呈现半岛、冰箱、高柜和操作台的位置。', preview: kitchen },
  { category: '空间设计', name: '居家书房', prompt: '把房间布置成安静的双人书房。参考图若为现状房间，保持墙体、门窗、尺度与原有采光方向。桌面侧向窗口，设置两个独立座位、开放书架和隐藏走线，保持门扇开启与座椅后退空间。使用现状参考图时沿用原机位、方向和画幅，无现状图时可用坐姿视角。输出一张写实效果图，工位灯光仅用于桌面，保留原有环境光，避免新增窗户或用透视夸大空间。', preview: '/ai-studio/templates/home-study.webp' },
  { category: '空间设计', name: '干湿分离卫浴', prompt: '在小户型卫生间原有边界内布置洗手台、马桶和玻璃淋浴隔断。参考图若为现状卫浴，保留墙体、门窗及已明确的排水点，禁止将湿区扩到室外。淋浴区独立排水，通道与门扇开启无冲突。用防滑地砖和壁龛呈现一张写实效果图，新增柔光仅照亮镜前和洗手台附近，保留其余区域的原有光照，清楚展示干区与湿区的分界。', preview: '/ai-studio/templates/wet-dry-bathroom.webp' },
  { category: '旧房改造', name: '客厅去杂焕新', prompt: '严格基于参考图进行局部翻新，不要重新生成另一间客厅。保持原图机位、朝向、透视、画幅及墙体、门窗、地面不变，禁止镜像或调换左右。沙发、茶几等原有主要家具保持画面位置、朝向、尺寸比例和相对距离不变。只清理散落杂物；仅在原电视柜位置改为简洁的封闭式收纳，在沙发旁不挡通道的位置增加一盏落地阅读灯。阅读灯的光效限于阅读区，保留整屋原有色温、白平衡和曝光。除这些明确修改外，其余内容保持原图。', preview: sceneRenovation },
  { category: '旧房改造', name: '小户型扩容', prompt: '基于参考图对小户型做局部改造，保持原机位、透视、房间尺度、墙体、门窗与湿区位置。用靠墙通顶柜和折叠餐桌释放通道，柜门和餐桌展开后都不得挡门。浅色仅用于需要更换的墙面饰面，保持原图整体曝光、白平衡和环境光。未涉及的家具和饰面保留原状。输出一张同视角效果图，禁止拆墙、打通房间或扩大画面中的空间。', preview: sceneRenovation },
  { category: '旧房改造', name: '适老化卧室', prompt: '在现有长辈卧室做局部改造。参考图若为现状卧室，保持机位、透视、墙体、门窗与常用家具的原位置，清理床边与入口的通行障碍。仅对可改造的门槛或地面高差做平整过渡，增加床头与入口双控照明和低位夜灯，使用哑光防滑材质。新增灯光仅影响床头、入口或夜灯附近，沿用参考图原有的照明时段、整体色温和曝光。输出一张同视角效果图，保持床边通道清晰。', preview: nordic },
  { category: '旧房改造', name: '阳台洗晒整合', prompt: '基于现有阳台做局部改造，保留机位、透视、地面尺度、窗户、栏杆和排水点。仅将洗烘设备、洗衣池和清洁工具柜沿靠近给排水的一侧布置，保持窗扇可开启、通道可通过，并留出晾晒位置。输出一张同视角效果图。禁止封堵通风、外扩阳台或改变窗户和栏杆形式。', preview: '/ai-studio/templates/laundry-balcony.webp' },
  { category: '软装搭配', name: '客厅配色提案', prompt: '基于参考客厅生成软装配色效果图，保留原机位、透视、墙地面、门窗及灰色沙发的外观和位置。仅搭配窗帘、单椅、抱枕和地毯，暖白和鼠尾草绿仅用于这些新增软装，保持原墙地面、灰色沙发和其他家具的材质色及原有环境光，保持通道畅通。画面一角附简洁材质色板，避免遮挡主体。禁止重排现有家具或改造硬装。', preview: lounge },
  { category: '软装搭配', name: '餐厅分层灯光', prompt: '为四人餐厅制作同机位双联效果图，左侧为日常用餐，右侧为夜间。两幅画面保持相同构图、房间结构、餐桌椅、餐边柜及材质，左右仅改变光照状态，保持家具和墙地面的材质本色。餐桌吊灯集中照亮桌面，餐边柜灯带提供间接补光，保留阴影细节。禁止挪动家具、增加窗户或改变装修风格。', preview: '/ai-studio/templates/dining-lighting.webp' },
  { category: '软装搭配', name: '东方茶席', prompt: '在参考空间的窗边布置双人东方茶席，保持原机位、透视、窗户、采光方向、墙地面和其余家具位置。只在窗边空闲区域放置胡桃木茶桌、两个座位、亚麻帘和单枝花器。茶桌不得挡窗扇或通道。新增软装沿用原图照明，保留整体色温、白平衡和曝光。输出一张同视角效果图，保留墙面留白，禁止添加大件装饰或更换硬装。', preview: walnut },
  { category: '图纸表现', name: '彩色平面布置图', prompt: '将参考户型转为一张正投影俯视彩色平面图，保持原图外轮廓、朝向、墙体比例、门窗位置及各房间边界。仅在可确认的功能区补充比例合理的家具、地面材质和清晰短中文标签。保留通道与门扇开启空间。禁止镜像、旋转、增减房间或编造尺寸。信息不足的区域保持简洁。', preview: scenePlan },
  { category: '图纸表现', name: '轴测空间分析', prompt: '基于参考户型绘一张无顶盖的等轴测空间分析图。转换观察视角时保留原户型左右关系、墙体比例、门窗位置、房间边界和连通关系。用克制的色块区分公共区和私密区，用细线标示从入口通向各房间的主要动线，动线沿可通行区域绘制。禁止补画原图缺失的房间、墙体或门窗。', preview: scenePlan },
  { category: '图纸表现', name: '室内水彩手绘', prompt: '将参考室内图转换为淡彩水彩手绘。严格保留原图机位、透视消失点、画幅、室内结构、家具轮廓与位置以及主光方向。只改变表现媒介，使用细钢笔轮廓、透明水彩叠色与纸面留白，保留参考图的整体冷暖关系和主要材质色相。禁止镜像、改布局、增删家具或把原空间改成另一种室内风格。', preview: daylight },
];
