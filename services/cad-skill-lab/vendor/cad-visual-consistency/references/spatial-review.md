# v1.5.13　先核结构，再核风格

## 一张图从准备到确认

按原有 production 流程操作。客户只提供资料、确认疑点、选择及批准，不要求其填写技术表格。每个机位一次完成取证、结构验收、风格验收、修复与复检。严禁先批量生图再补台账。只生成了候选但未跑完下列检查时，明确标为待核，不得充当新基准。

1. 从原 CAD 确认图面方向和实际北向，勿默认上北。记录墙段、转角、开口两端、门扇、无门洞、固定玻璃与可动扇、设施所属墙、家具数量方向及高低关系。用同版详图和明确答复消解歧义。箭头不能单独证明楼梯或高差。已澄清的内容不重复问。
2. 依据原图定机位。先在平面沿视线走一遍，列出左右界、近中远景和每个可见缺口，检查物体占位及遮挡。隔壁有厨房不等于能看见岛台。房门开口可见不等于卫生间全景可见。门、玻璃、栏杆、矮柜不得一律当成实墙。镜头装不下就缩小取景范围或调整合法站位，不准拆改墙、移窗、扩入口、制造独立柱或虚构采光。视角不确定且可自行更换时优先换机位。
3. 先填 production-plan.json 的 views、layout_rooms 和其他原有字段。识图文件已有后，执行 frame-template 获得空白 frame 和可用引用。填完各机位再按原 scope、snapshot、签认、audit-template、audit 顺序锁定。旧项目先备份，在副本补字段、重审，不沿用旧候选的通过结论。签认后的真实客户更正必须更新事实依据。
4. brief 预核并查看 sequence。先鸟瞰，后在依赖允许时先玄关等跨空间或遮挡复杂的镜头。按 sequence 串行。每次 begin 必须使用真实原 CAD 和锁定的批准鸟瞰（鸟瞰初图除外）。只引用对应房间的必要资料，不得把退件当成设计参考。局修稿只作被编辑底图。
5. 打开本轮实际图片，先在不知道期望答案的情况下按对象记录所见和位置，再逐项对照 CAD、客户更正及本版鸟瞰。执行 review。结果为 failed 时立即集中局修，unknown 时先补证，QA_REVIEW_REQUIRED 时沿用原预算与兜底。只有 structure_passed 可进入 style-review。任何结构错误、未知或证据冲突都不能被视觉表现抵消。
6. style-review 通过后才允许 preview、approve-bird、下个机位或打包。客户曾选中的待改鸟瞰不可直接批准。若客户明确指定旧图作为参考，先按 CAD 复核，列出不可继承的偏差，修正后重新批准。客户看到了候选、说继续或喜欢色调，均不等于结构通过。
7. 在 structure_passed、style_unknown 或 passed 时发现结构漏检，立即退件，不补做虚假的风格结论。房间图有错，用 reject-view 指向同一 view、sha256、snapshot，提交 reviewer、location、expected、observed、box 和 evidence。撤销发包资格，按原轮次分级返修。若根因在鸟瞰，用 flag-bird 撤回基准及依赖，不能只修某个房间掩盖错误。若原图理解错了，退回识图签认，不能继续沿着错误依据出图。

## 逐房结构与家具记录

每个房间 ID 独立维护 answers.json 的 whole_house.rooms[房间ID].anchors。鸟瞰读全屋，分房按同一 ID 取子集。不得把基准鸟瞰截下一块重新猜房型。对每个可复用的空间先沿原图按顺序记录界墙、入口两边、窗洞、相邻房间，再沿反方向复读。两次结果矛盾先复核资料，不生成试错图。

- 每间房必须有 enclosure（实墙、门窗与转折关系）和 furnishing（家具与设备的数量、朝向、占位、与墙和通路的关系）。另把每个会改变布局的对象或关系单列一个唯一键。例如床头墙、床侧通道、衣柜开口、沙发背墙、电视对向、餐椅数量、桌子长轴与窗的夹向、固定玻璃和可开启扇。不能用“布局一致”笼统签认。
- 卫生间逐间增加 access、basin、toilet、shower、partition、window。先查从哪个房间经过哪几道门，再查干湿区之间是否另有短墙、门洞、门扇、玻璃或转折。画出真实的通行顺序和遮挡顺序，逐一确认台盆、坐便、花洒、淋浴窗的归属墙和朝向。主卫与次卫、同户型两个卫生间都不可套用彼此的空间关系。镜中影像单独追查来源，不作第二扇窗或第二个开口。严禁为让三件洁具同时入镜而取消干湿区墙门、增加窗或加宽进深。
- 厨房逐间增加 access、hob、sink、worktop、seats、window，分开记录灶槽所属墙、岛台朝向与连续性、通路和座位。侧向关系须按机位投影，禁止机械照抄平面左右。客厅反看玄关、卧室看套卫等交叉视角须共用同一墙段和门洞编号，复核正反视向。
- 各项填 location（原图页码与定位）、expected（原图坐标系中可辨别真假的具体事实）、status（drawing_clear 或 customer_confirmed）。涉及实墙时填 wall_id，其编号必须属于本房间，并在 expected 中写“墙段W编号”，按原始编号替换。access、window 另填 element 为本房间已核实的具体开口 ID，有多扇时另增键逐扇查。确无窗时填 placement=absent 和无窗依据。通透开间以原图可追溯边界为准，不得为填表编造实体门。
- 不靠墙的设施、家具用 placement 记录 freestanding、floor、divider、open_boundary 中经核实的一项。furnishing 为组合清单时可用 group，具体设备仍分列。不存在的设备仅凭明确图证或客户确认使用 absent 并写明依据。图纸留白不允许默认不存在。关键位置不清、仅凭惯例估测、识图答案与原页冲突，进入原问题清单，解决前拦截。
- 清单键为 anchor:房间ID:项目键。audit 中 source、location、reverse、value 独立复核，value 用核实的事实，必须和登记内容一致。客户确认要关联问题编号和原答证据。实图 review 要从图像独立判断 observed_room。它应等于 target_room，后者默认取该机位 layout_rooms 首项，跨空间机位显式写明目标。不能认出房间就退回复核。每项可见的 layout_results 须核对实际所属墙或布置，填 binding 为 wall:原墙号 或对应 placement。观察证据用自己的话写，按现场所见填，禁止从期望自动复制。对不上据实报 fail，不能确认报 unknown。完全遮挡的对象只核遮挡关系，禁止替隐藏物体作证。
- 两次核对各管一件事。先把 CAD 和鸟瞰逐项核对，任何来源冲突都先处理。再对候选独立记录事实，比较布局、可见范围和相对位置。用“图面”和“镜头”明确区分方向。若结构数据、独立观察、分项结果或总评彼此矛盾，一律拦截。先回看图像及定位证据，保留被驳回的记录。不得照抄正确答案重交。脚本只能检测可编码的矛盾与部分明确文字，所有空间仍须逐项看图。

## 机位与约束字段

沿用命令 `python3 scripts/project_tool.py production 项目目录 动作 --request state/请求.json`。每次填真实 view，没写时为 birdseye。frame-template 只生成草稿，不能代替审批。frame 进入原 views 的版本绑定。

- 分房 frame 填 room、eye、aim、foreground、middle、background。eye 和 aim 取同一张图上左上角为原点、向右向下增加的归一化坐标。机位应在可用空间内。跨室的填 cross_space=true。全景也要指定主朝向，另查环视接缝。鸟瞰只需 rules，不套用人眼视线。
- 每个 rules 键为稳定编号，值含 ref、field、expect、basis。ref 必须是原清单键，basis 要写原页位置、构件和可核实关系。至少一项禁止虚构的 exclude 和一项实际空间关系。按真实风险增加，不能用空泛占位。室内把每个涉及的布局键逐项标记 visibility。visible 可核全项，partial 必须注明 by 和 exposed，blocked 须注明 by，outside 为画外。by 指同一机位可见的遮挡对象。部分可见只查露出部分，禁止签认其后不可见的事实。核实布局必须看见的对象不可通过标画外规避，必要时选可验证的机位。
- 强制把本项目的关键关系变成独立可比项。例如果盘和纹理可变化，灶、槽、窗、墙、岛台、座位及动线不随构图互换。使用 host_wall 关联已登记墙段、count 记整数、order 记顺序、side 记相对另一锚点 relative_to 的 left 或 right。其他可用 level、axis、leaf、opening、continuity、relation。exclude 的期望固定 absent，basis 明确禁止添加的东西。鸟瞰门扇逐项核对 closed、open、leafless。
- 对确认为连续、不透视且覆盖视线高度的实墙，在 prediction 的 wall 上写 opaque_segments，填 path 中起点从0计的线段编号，先按真实开口拆段。仅对这些已确认墙段检查二维视线交叉。两处 object: 锚点在同一图页且都在机位前方时，side 校验投影方向。实测左右通过候选框中心点比较。不得把窗洞、低墙、落差或透视尺寸从平面猜成确定事实。

以下只演示规则片段。请按具体项目替换，不能把示例房型、家具或开闭状态移植给其他客户。

```json
{
  "island": {"ref":"object:I1","field":"visibility","expect":"blocked","by":"object:W2","basis":"平面1，入户右侧连续墙段挡住岛台"},
  "column": {"ref":"object:W2","field":"exclude","expect":"absent","basis":"平面1，转角墙旁无独立柱"},
  "sink": {"ref":"object:S1","field":"host_wall","expect":"object:W5","basis":"平面1，水槽在窗侧墙"},
  "lateral": {"ref":"object:S1","field":"side","relative_to":"object:H1","expect":"left","basis":"由岛台后端朝灶台看，水槽投影在灶左侧"}
}
```

## 同图验收与退件

- review 保留原来的完整结构、来源和回执参数。spatial_results 与 frame.rules 键须完全一致。每项填 actual、observed、归一化 box。actual 用独立看图读出的事实编码，遮挡物写 by，部分露出写 exposed。看不清填 unknown。禁止抄期望值、从原图反填成图所见或把未知填为不存在。禁见物没有出现时，框选本应起遮挡作用的墙段或已检查的区域。门扇 source_results 通过项另填 leaf_state。修复后 repair_review 的 modified、boundary、whole、related 各填 result 与独立 observed。fail 加精确 box。整图被多个框拼满也会退回。先一次列全结构偏差，不能只改首个问题。
- 逐房返修先按[逐房工单](production.md#逐房工单)判别。只在 repair 时按 begin 的差异和保护区局修。锁定正确的机位、窗口、家具和未修改区域。禁止为恢复材质顺带换门、改墙或挪设备。范围外像素变化仍执行原有保护规则。若仅有同图核验资料缺失，提交新凭证复核原图，不重复生图。出现 blockers 时先核实并纠正记录，绝不能把记录被拦截解读为通过。
- style-review 请求沿用 view、ticket、sha256，加 review 返回的 structure_receipt、reviewer、独立的 proof 文件及 style_results。material、color、light、details 各写 result 和成图所见 observed，fail 加 box。先查跨房间共享地面、同一张桌子和同一组柜体的一致性，再看色调、材质、灯光和极简细部。视角变化不应改变桌面材料、地板或窗型。风格不符也要局修，修后从 review 重新开始。style_unknown 仅补交独立凭证重查本图，不重新生成。
- 结构清单各大类按原权重。类内原清单、房间事实与空间关系三组通过率取适用组中的最低值。分数只反映登记事实，不能抵消明确偏差，也不能证明毫米级准确率。遮挡判断仍须实际看图。

## 对话可见待审稿

默认可在同一对话展示待审稿，不向第三方公开。显示的图片仍要逐张保存真实文件和调用回执，完成两阶段复检。宿主不能取得真实回执时只记录未验收，禁止猜测、伪造或手填虚假通过。
