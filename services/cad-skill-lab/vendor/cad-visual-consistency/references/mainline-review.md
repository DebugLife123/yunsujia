# v1.5.13 主线制作和复检

用户继续上传平面图和手头已有的立面、剖面、节点及参考图。下述字段由执行者在原有项目记录内维护。对照原图后可确定的内容直接采用。

| 步骤 | 输入与动作 | 输出、放行及失败处置 |
|---|---|---|
| 1–2 识图 | 从目录辨认楼层、版本和图种；对照完成平面逐区读轮廓、用途、墙、门窗、阳台、固定家具及方向。分别描述相邻和实际入口，按图面通口逐段列出到达路径。 | 复用 prediction.objects、页码、位置和证据。在原 answers.json 增加下面的 whole_house。窗可标相邻，不可充当通行边。 |
| 3 澄清 | 有疑点先复读资料及已确认答复。影响结构的项目放进原 recognition-confirmation.issues，带页码、位置、可能解释及影响；用 provider-questions --cards 汇总。 | 原来源、疑点、答复、签认和快照同版才可出图。未确认或无法验证的结构停在本步。与本机位无关的非结构问题沿用原分阶段规则。 |
| 4–6 清单和指令 | 全屋只维护一份签认清单。各机位 objects 文件和同版详图提供机位资料；结构以全屋清单为准。读清单、原图和批准的风格文件，交叉核查文字本身的含义，去掉与结构冲突的风格安排。 | production brief 可在有资料签认的项目上读取指令草稿，返回 dispatch=false。位置、可读数量、朝向、固定属性和通路在前，风格在后。机位遮挡的对象不强行露出。 |
| 7 调用 | 仍从 production begin 取得 ticket、prompt、inputs、output_format。需要复核拟发送指令时传 request.prompt；字面遗漏、增加、改写都会阻断。将返回的 prompt 原样交给现有内置 GPT，按原授权附参考图；模型只能接收图片时从对应原页制取依据图并保留其来源。 | 保存真实宿主实际发送的文本。review.actual_prompt 与本轮登记原文必须一致。缺回执保持待查。鸟瞰由客户明确批准后才能制作分室图。 |
| 8 全检 | 打开真实原图与真实候选，逐项看当轮 layout_checks、source_checks，检查整景、边界、相关机位和像素。补全[机位与空间验收](spatial-review.md)的 spatial_results。结构通过才可单独执行 style-review。 | layout_results 按原 ID 填 observed 和 result（pass/fail/unknown）。可修的 fail 另填在当前候选上的归一化 box=[左,上,右,下]。全局 local/scene/related 的 fail 或 unknown 在 review_details 同名项写 location、observed。看不清写 unknown 并定位补证，禁止代签通过。 |
| 9 返修 | 逐房结构错误走[整张重生](production.md#逐房工单)，仅在局修时将同轮所有已见差异合并，指定修改范围及原件。通过既有 GPT 编辑工具处理，返回候选后每项重新检查。 | 保护矩形之外的像素；区外改变或区内零改动均判退。上轮破坏保护区时仍引用损坏前的底图。同画幅按实际解码像素比对。上一轮明确记录的整幅尺寸错误允许改回约定画幅，重新做全部视觉核验；跨分辨率无法声称像素一致。全幅尺寸错误单独复核，不用区域扩大掩盖局部失败。 |
| 10 停止 | 复用原持久化轮次、逐图复检和发布判断。 | 鸟瞰初图加三次自动局修，其他机位初图加两次。通过即停。耗尽后返回 QA_REVIEW_REQUIRED 和 differences。仅鸟瞰按[客户纠偏](quality.md)筛选两图；缺证据不进入兜底。单案五轮授权不迁移、不自动启用。 |

## 最小填写示例

在原识别 answers.json 的顶层增加 whole_house，随原预测及答复一起 snapshot、核实并签认。rooms 以原 room ID 为键。members 只描述构件归属，房间和构件同用原图 ID。下例为字段示例，项目执行者须按自己的图替换。固定家具或阳台确实没有时写明原页依据。方向看不出的写明限制；影响布局的限制进入原提问环节。可读数量、方向及尺寸写入原对象字段或 constraints；未标尺寸保留未知。

```json
{
  "outline": "第1页，入口侧退台，左侧外墙连续",
  "members": {"W1":["R1","outside"], "D1":["R1","outside"]},
  "rooms": {"R1":{"use":"起居室","direction":"按图面向上","adjacent":["outside"],"from":"outside","route":["D1"],"balcony":"第1页本区无阳台","fixed":"第1页左墙有电视柜","furniture":"第1页，三人沙发一组靠右墙朝左",
    "anchors":{
      "enclosure":{"status":"drawing_clear","location":"第1页，R1入口侧","expected":"入口接外部，左墙连续"},
      "furnishing":{"status":"drawing_clear","location":"第1页，R1会客区","expected":"右侧一组三人沙发，对向左墙电视柜","placement":"group"}
    }}},
  "constraints": {"电视柜定位":{"room":"R1","status":"confirmed","location":"第1页，左墙","expected":"固定电视柜在左墙"}}
}
```

按[逐房结构与家具记录](spatial-review.md#逐房结构与家具记录)补齐所有房间的专属事实与设备位置。用原房间编号填各分房、全景计划机位的 layout_rooms 列表。较大开敞空间可由已有确证起点开始记录路径；door、opening、stair_access 必须有真实来源、两侧空间和位置，opening 对应同页墙。不要为了填表虚构通口。constraints 的状态可用 confirmed、pending、unverifiable。影响布局的待定项登记一次原 issues，确认后在同版清单更新。风格以原 scope 中签认的文本 brief 和 style_references 为准。模型自报收到资料或自报检查均不能代替真实调用和看图。

当前宿主可直接显示待审稿，中转的项目授权见 [运行与中转](portable.md)。

既有项目先在副本补录缺少字段、重新快照并按原流程确认。原输入、认可旧图和轮次保留。已扣轮次的旧候选缺实际指令时走原 reconcile 或人工核查，不伪补回执。普通的“继续”不能作为通过记录。
