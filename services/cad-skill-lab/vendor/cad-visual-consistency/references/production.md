# 本机生产入口 v1.5

对话中的执行者负责操作 CLI，客户只需提供图纸、风格和决定。草稿可在当前对话展示。只有客户明确要求全景时才登记该任务。客户批准的文字风格方案可代替图片参考，记录其范围、颜色、材质和光照。

## 清单、依据与按阶段提问

先运行 project_tool.py init 项目 --name 项目名 --recognition。旧项目在副本迁移，补登记 recognition_required、structure_inventory、provider_review_required 和各自所需证据。根据实际房间填写 state/project.json 的 requested_outputs，birdseye 为 1。逐条列出每个将出图的房间及用途，允许客户一次确认。保留图纸、同版补充资料、房间、墙、门窗、设施和机位 ID。
从图纸或同版局部可以明确的对象直接记录。原疑点自行读清时，可记录 resolution=drawing_clear、status=resolved、location、reviewer 与实际 evidence；以当前图源核验后再签认。客户代定的概念设计须记录具体对象、位置、授权来源及决定，在 provider_replies 或 card_replies 登记该图版答复。只有本阶段确实看不到的非关键疑点，才记 required_for（例如 ["room:客厅"]）及 defer_reason；其余未解决项按现有门禁处理。运行 provider-questions 项目 --cards --stage birdseye 或 --stage room:客厅。可选解释写在 options，保留“暂不确定”。客户答复前先复读；全套交付时复查所有疑点。

在 references/production-plan.json 保存 schema_version=1、style（项目内风格简报路径）、style_references（实际风格图路径列表）、views（按 birdseye、room:房间名、panorama:名称 建索引）。每项先按[逐房与机位验收](spatial-review.md)补全 anchors、layout_rooms 和 frame。再填 camera（图上位置、朝向、应见和禁见对象）、objects（此机位对象材料表路径）、filename（唯一的 PNG 交付名）。可选 same_version_sources 为同版立面等项目文件，depends_on 为需先通过的相关机位。源图从当前识别预测读取，不能用 AI 补图替代。
统一调用 scripts/project_tool.py production 项目 动作 --request 项目相对JSON路径。路径由执行者传入，客户无需编写 JSON。`scope` 请求示例 {"source":"inputs/平面.pdf"}。用其返回的 project_id、scope_sha256 连同 confirmed=true、客户原答与来源，存为 evidence 内审批记录。plan.approval 中填写 provider、text、evidence 及该证据的 sha256。保存计划后 snapshot、核对识别的版本与证据，再 recognition-check 项目 --stage birdseye。换输入、风格、对象、清单时重新核实授权。当前材质或图纸发生变更，客户确认文件还需写 change_reason，说明客户批准的实质变更。修改文件名或提示词不能当作新一轮预算。

### 机位上的可选详图

执行者在已有机位对象表（objects）中记一行对应关系，例如“客厅／电视墙 W03，平面索引 B → E-02 第 3 页 B 立面，同版；依据为悬空柜和竖向分格”。剖面按剖切位置与方向定位，节点按详图索引绑定到墙段或具体构件。原页含多个空间或立面时，在项目内保存带原图号、页码和裁切位置的单页或局部副本，将该副本加入本机位的 same_version_sources。只选当前画面用得上的局部；别把整本图集放进全局风格参考。无适用详图可省略该字段。提交生图及逐图内审时按原入口核对实际输入和对象表。文件摘要可以验证所用版本；墙面与图纸是否对应仍须回看原图核实。

## 鸟瞰门扇画法

鸟瞰 begin 返回 door_display 及每个已登记门对象的 source_checks，返修沿用。执行者把默认关门要求传给生图工具。只有客户明确指定开门时，在 birdseye 机位写 open_doors，例如 {"D03":"客户要求入户门打开，展示玄关动线"}。原图开门弧线不构成例外。登记为门的对象若经确认只有洞口，可在识别对象写 has_leaf=false；若明确记为未辨清（null），先回原图复核。没有门扇的通道禁止补门；不因平面未画门弧就认定无门，例如推拉门须按自身符号判读。每扇登记门的实际观察写入原有 source_results，按项目图纸逐一复核关合、洞口、门框、门型和通路，留存对照证据。

## 已通过的鸟瞰后来发现结构错误

同一房间的通行路径要按“从哪处 → 哪段墙上的哪种开口 → 进入哪间房”复读。查小窗时核对相邻空间、宿主墙段和转角两边；查楼梯时把可读的逐级踏面、平台、转折和扶手侧分别对照，不把平面转向箭头当作高差证明。当前可见的立面与平面分别约束家具构造和摆位。图上标圈、截图、客户明确纠正只登记到对应项目和楼层。对象表与 review 的 proof 写原图定位、候选可见事实与结论，不把风格相似当结构通过。
遇到客户明确纠正、局部标注或已知易错且影响本机位的对象，在原有机位计划内填 source_checks。键使用项目内对象标识，值写“原页位置与要看到的事实”。例如门洞可记录“平面第 1 页，次卧阳台侧墙：从阳台经推拉门进次卧”。已有证据由执行者录入，客户无需填写。begin 带出这些事实；review 的 source_results 逐项填 result（pass、fail 或 unknown）与 observed（候选画面上所见）。缺项不能结案，任一未核验或失败项阻断该图。普通机位无此类对象可省略。声明、看到与实际正确仍由查看原图的人负责。
局部返修影响邻近物件时，复用该机位已有的 source_checks 和 review 的 local、scene。先依平面核构件占位、转折与相邻物件，再按相机位置和方向核前中后景，最后在完整候选上查轮廓连续及实际遮挡顺序。把错位、错误叠压或不可核验写回对应项。局部通过不能抵消整景失败；新局部、原图和透视无法证明的事实不补猜。
若已通过的鸟瞰与这些依据冲突，执行者调用 production 项目 flag-bird，传当前鸟瞰 sha256、snapshot、reviewer、location、expected、observed 及 evidence（项目 evidence 内的对照记录）。仅在核实具体差异后执行。该动作撤回本次批准，作废依赖该图的房间审查及发包资格，保留原件和轮次；在途调用先 reconcile。复用 begin 局修鸟瞰，review、preview、approve-bird 完成后重查受影响机位。返修达到原轮次上限即停。按原始图纸纠正绘制错误，无须把明确事实再问客户；变更设计要求按原审批流程处理。

## 候选通道与轮次

每个机位按[机位与两阶段验收](spatial-review.md)登记 frame。草稿可见，不代表通过。先按[审核与纠偏协议](quality.md)完成 audit-template 和 audit。内置通道无需登记；中转配置与一次授权见[运行与中转](portable.md)。

1. `begin` 请求 {"view":"birdseye"}。先检查资料、清单、批准、已知的工具故障和所选通道，持久化轮次才返回 dispatch=true、ticket 和 inputs。只有拿到新 ticket 的执行者可按授权向已验证宿主提交一次。actual_inputs 来自实际调用回执（含各路径和完整摘要）。重复 begin 返回已有 ticket，dispatch=false；对照宿主调用台账，结果不明继续等待。宿主需支持按 ticket 去重。核实此前确未调用或结果已被隔离后可 `reconcile`，记录 view、ticket、outcome=never_dispatched 或 quarantined、reviewer、notes、evidence；保留原始调用记录。经宿主核实且留有证据的 never_dispatched 不占出图次数；结果不明或已生成后隔离的调用不能按未发送处理。
2. 每次候选放在 state/private-candidates 下单独文件，保留生成 ID、原生像素、实际规格、任何后处理授权与步骤。对每个候选先看原图与候选局部，再看整景和关联机位；记录具体位置、差异、动作、对应源图及边界，不可用统一“合格”代替。运行 `review`，提供 view、ticket、channel、actual_inputs、generation_id、file、sha256、reviewer、proof（evidence 下的报告）、notes、action_taken、local/scene/related（pass、fail、unknown）。像素由脚本解码。鸟瞰初图后最多自动局修三次，其他机位两次。自动修复沿用上次候选，达到上限报 QA_REVIEW_REQUIRED，仅鸟瞰可按[纠偏协议](quality.md)由客户选定底图。证据缺失提前停。内部合格图不是客户已批准图。
   结构通过后对同一实际文件执行 `style-review`，详见[验收字段](spatial-review.md)。未通过不得放行或申请下一张。
3. `preview` 仅取当前已通过的鸟瞰，展示准确文件，询问客户一次。 `approve-bird` 请求带 preview 返回的 sha256、snapshot 及 provider、text、evidence。房间用自己的 view 依序执行 begin、review、style-review，禁止并行跳过复检。提供给生成器的文件包含同版原图、批准鸟瞰和对象/风格依据。只把通过的关联机位用作交叉核对和外观参考。
4. 按旧项目记录规范把通过件登记到 outputs 和 QA 记录（原件与副本摘要一致），check 完成后 `pack`。打开从真实 ZIP 生成的房间总览，逐项对图。 `release-check` 提交 pack 返回的 archive、sha256、overview_sha256、snapshot，另附 reviewer、room_mapping_review、evidence。发送端仅接收此动作通过的确切字节并在交付时再次核对摘要；最终账号访问与重复发送控制属于宿主。pack 与 release-check 本身只写本机，不发送文件。禁止拿独立归档诊断器的一次成功结果代替生产放行。

所有生产状态保存在 state/production-ledger.json。单机每个项目串行变更并原子保存；禁止手改轮次或清空状态以绕过失败。跨机器宿主需提供等效事务及存储、实际渲染适配、花费授权和独立发布端。缺少旧项目的真实批准记录时停在补证步骤。


### 原生尺寸优先

新项目 state/project.json 默认 resolution_mode=native。尺寸合乎构图且能看清当前要核对的对象时，按实测宽高登记，继续审核。若模糊到无法核实门窗或材料等关键细节，标为不可核验。无需仅为凑 4K 放大或重画。仅客户明确约定 4K 时填 4k。旧记录无此字段时沿用原 4K 约定；负责人放宽该项目要求后可改为 native，再按现有 scope、snapshot 和版本确认流程更新。打包用每个已通过原件的实际尺寸验收。

客户指定比例或尺寸时由执行者写入 state/project.json 的可选 output_formats，再按原审批流程保存。例子：{"standard":{"ratio":[9,16]},"room:客厅":{"pixels":[1200,1200]},"panorama":{"pixels":[3000,1500]}}。standard 是普通图项目默认；birdseye、room:房间名、panorama:机位名可分别覆盖，单项覆盖为该机位的完整要求。ratio 和 pixels 均按宽、高排列；只指定像素时自动推导比例。比例和像素同时指定应完全相符。明确约定 4K 又改画幅时，采用双方明确的像素尺寸。用于生图或局修的宿主接收 begin 返回的 output_format，按该规格组织构图。工具无法支持时先说明，避免拉伸或无授权裁切。客户没有定制要求时直接使用默认，不增加提问。

主线 v1.5.13 的 begin/review 新字段及集中修复见 [十条执行细则](mainline-review.md)。旧撤回记录无候选区位时，可在下一次 begin 请求中补 baseline_box。

## 逐房工单

适用于 v1.5.13 的 room 和 panorama。原有的平面签认、鸟瞰审核、客户批准、机位顺序和发布条件全部保留。旧版工单不自动改签。未完成的旧项目在备份副本核对版本和重新签认，保留原记录及轮次。客户可指定基准候选，仍须按原流程核实后批准。approve-bird 的 scope 只能为 birdseye，未填自动限于本张。

1. 先在原确认清单中分别登记关键墙段、转折、设备安装关系、家具及通道，逐项建立 frame.rules。跨房间画面将两侧房间列入 layout_rooms，涉及其他关联机位用 depends_on。按 brief 返回的 room_template 读图填写 begin.room_card。首轮必填，同一基准同一机位后续复用。不把上次构图的错误当事实。
2. cad_box 和 bird_box 分别取自目标房间所在原图页、批准鸟瞰，独立填写左上到右下的 [x0,y0,x1,y1]，坐标均在 0 到 1 之间。包含关键墙段、家具和相邻敞口，保留周边，不能用全幅冒充局部。scale 填原标注或可核实的比例关系，boundary 填实墙、转折、开口、遮挡和固定设备的安装关系。没有标高或深度就不报精确数值。
3. items 以每个 furniture:房间编号 为键。逐件填写 name、count、position、facing、appearance、visibility、by。数量大于零时还需填写 pose。同款且同向的同组可写数量，朝向不同须分开。原图无家具时填 count=0，position 说明明确依据，视角未拍到不能作此结论。visibility 用 visible、partial、blocked 或 outside。partial 与 blocked 的 by 指向 frame 中可见遮挡物。不可见部分只核遮挡。下例只说明格式，不得带入其他项目。

```json
{"view":"room:会客厅","room_card":{"cad_box":[0.422,0.126,0.625,0.514],"bird_box":[0.47,0.02,0.72,0.58],"scale":"近方形，靠窗另有浅进深带","boundary":"右侧沙发远端有短墙，左侧屏面浅嵌","items":{"furniture:R1":[{"name":"直排沙发","count":1,"position":"靠右墙","facing":"朝向电视","pose":{"wall":"object:W2","direction":"toward","target":"anchor:R1:tv","relation":"plan_right","relative_to":"object:T1"},"appearance":"米白圆角布艺","visibility":"visible","by":""}]}}}
```

4. begin 由原图页自动导出全图与局部，锁定批准鸟瞰及局部，并追加通过的相关机位。PDF 使用 pypdfium2。执行者打开每一张检查是否对应本房间。仅在 dispatch 为 true 时使用返回的完整 prompt，按 reference_images 顺序提交图像并记录实际路径、输入摘要、生成标识。inputs 是完整来源清单，不能把 PDF、JSON 当作已提交的图像。宿主不能完整承载时先停止，不能静默丢图。未调用的错误工单用 reconcile 登记 never_dispatched 和真实依据。
5. review 保留原字段。actual_reference_images 按实际提交的图像角色与项目相对路径原序登记。room_results 覆盖全部 room_checks，逐项填写 observed、result、box，unknown 可不填 box。家具还须填实见 visibility，visible 须填实见整数 count。先记录所见和位置再比对，禁止把预期复制到回执。数目和遮挡不一致自动退回。每个 linked 项核同一边界、连接、家具朝向及反向视角遮挡。外观问题留给独立 style-review。宿主回执由执行者核实，脚本只能核对已登记的文件和记录。
6. review 退回的结构、整景、家具布局或关联冲突默认 regenerate，拒用原失败图。单纯局部表面问题用独立风格复核或 review.local，已通过后发现的外观问题在 reject-view 明确 category=appearance，其余默认结构错误。重生和局修均填写 repair_review 的 modified、boundary、whole、related。unknown 只可对原件补证，第三次失败转人工。每次提交前核对当前机位和角度，机位本身有误须先修计划。pack、release-check 再核对逐房凭证和关联图摘要。禁止另写压缩包代替正式放行。


### 家具定位复核

按原图固定坐标登记。图纸上方对应 plan_up，反向取景也不交换图面方向。镜头左右另用 frame.rules 的 side 和实见框验证。示例里的 W2、tv、T1 需分别换成原图签认过的墙段、电视锚点和茶几编号。

| pose 子项 | 填写方式 |
|---|---|
| wall | 本房真实墙段 object:编号，独立摆放填 free。 |
| direction | 朝向 toward、背向 away、平行 parallel、垂直 perpendicular、对称无朝向 symmetric，或 plan_left、plan_right、plan_up、plan_down。 |
| target | 前四种填朝向参照物。无朝向与图面方向填 none。 |
| relation | plan_left、plan_right、plan_up、plan_down、adjacent、opposite、against、centered、aligned、inside、between。 |
| relative_to | 填相对位置所依照的对象。与 target 均只引用主清单的 object、area、anchor 或本卡其他家具完整键。between 需引用已核实的组合参照。 |

同一房间在关联机位中保持物件名称、数量和图面定位不变。机位变动只影响可见范围。若朝向或归属存在关键歧义，先回到原图核实。不得为凑字段填写 free 或 symmetric。

逐件读实图填写 room_results 对应条目的 pose，禁止照抄 room_card。完整可见时五项必填，局部可见只填写有实据的子项。完全遮挡只填遮挡者 by，画外不得填写定位。关键事实不能核实填 unknown。程序逐项比较已登记的观察值，明确冲突即退回，缺字段先补证。程序不会自行从图片识别家具，也不能验证所有自然语言表述。

开始前核对所读 SKILL.md 与实际 scripts/quality.py 中 VERSION 均为 1.5.13。版本不一致时暂停生产，明确选用同一完整版本，禁止把旧版记录直接标记为新版通过。

### 鸟瞰混合退修（本地修订 3）
原图和客户要求必须先核清。首件兼有已定位的失败和候选图上看不清的项目时，保留原审查 unknown 及完整台账，只允许同一签认基准一次按失败框局修。纯待核不派单。不得扩大到整幅、重置轮次或把待核当作通过；返图重验整套清单、改动区、边界及保护区。未通过结构和风格不得预览、打包或推进分房。
