# 从资料核实到可复用经验
资料图的线型、符号、图例、版本表达可成为读图经验。装修风格参考只指导本项目的色调、材质和造型。每位提交者有独立账户；角色只改变措辞，同时保留原图定位和证据要求。
先看图例、标题和局部原图。把仍不明的标识记入 state/recognition-confirmation.json 的 issues，提供 id、location（页与位置）、observation、reason、impact、status、severity。未识别出的对象也可用区域定位。未定位则先定位再发问。一张核对页集中展示；标识重复时可一问多个位置，只有提供者明确确认适用范围，才能关闭对应各项。
运行 project_tool.py provider-questions 项目 --role customer 或 designer。Skill 在当前会话展示问题和原图局部。资料提供者可以补依据、说明其他含义或暂不确定。答复后修正识别对象与墙/开口关系并复核冲突；确认成立才将 issue 设为 resolved，保留 reviewer 与 evidence。已确认的每项在 answers.json 的 provider_replies 按问题 ID 保存 status=confirmed、provider_ref、meaning、basis、source_sha256、run_id。新版图纸或新识别运行先内部核实现有答复的适用范围，随后重新生成快照和版本确认。旧项目如需此门禁，在其独立工作副本启用 provider_review_required=true。
未澄清且影响当前画面的疑点暂停相关阶段；明确与当前画面无关的非关键项，记明原因和适用机位，到对应阶段再核实；可以继续读图、补资料、保存。登录归属与提交者身份的真实性由网站服务端验证；本机测试只验证记录约束。
先把纠正记入本项目的错例。只有在授权脱敏后才整理成候选检查方法，用历史误例和不同提供者的未见图纸验证收益与退化，再版本化发布。能跨项目复用的是核实方法；按一种颜色在个案中的含义推断新图含义，仍需本图证据。

## v1.4 确认卡

识别器先在当前原图检查图例、裁切和上下文。剩余疑点调用 `project_tool.py provider-questions 项目 --cards --role customer`。设计师用 designer。项目文件夹由宿主从登录账号映射。读取返回的 basis 和原图位置生成一张核对页。needs_location 交回读图者补定位，awaiting_review 交回复核者，两个列表都无需向提交者重复发问。空卡时仍须运行 recognition-check。
同一页、相同的已定位图例 legend_ref、相同符号标识 symbol_key、观察描述与疑问原因和影响相符，才可合并。记录页码 page、位置 location；有坐标时在 xy 记录相对 PDF 显示页左上角的归一化坐标。画法或证据有冲突时单列；仅颜色相同不足以给出同一个 symbol_key。先显示所有位置，默认为未勾选。

收到明确答复后，把一条记录追加到现有 answers.json 的 card_replies 数组。复制出题时 basis 的 project_id、run_id、source_sha256；members 仅包含对方勾选位置的 issue_id、anchor 原值。保存 status=confirmed、provider_ref、meaning、basis（提供者给出的依据）。宿主应验证账号、项目及出题版本，保留原答和修改记录；“暂不确定”保留待处理。单个位置也可同样记。按原流程更新 answers 文件摘要、快照及识别版本确认。核对对象及归属后才逐项记 resolved、reviewer 和 evidence，再运行 recognition-check。后补位置，即使长得一样，也不在旧答复范围中。网页可以将勾选、版本校验和保存合并为一次提交。

每个待问位置列出确有依据的备选 options。能推荐解释时，recommended_option 必须来自该列表，recommendation_basis 写明当前图号、局部或适用的客户原答。展示时将第一项标为推荐并显示理由，不预选。缺少依据时，首项推荐补看该处资料；末项 free_text_option 始终接受客户自述，可同时附局部图。自由补充须保存客户的实际文字；点“暂不确定”、请求补资料、空补充或不回复均保持待核。切换运行后，同项目、同源、同位置内容一致的已确认卡转入 awaiting_review，由执行者内部核对沿用并留痕；仅在发现实质差异或新冲突时说明变化后向客户询问。旧单条答复缺少定位时，先人工查回原答，再决定是否有必要联系客户。

当前冲突位置收到一份明确回复后，移入 awaiting_review；客户无需重答。内部逐项复核并记录证据后才可关闭。存在两种相互矛盾的现行回复时，仍显示冲突问题并暂停相关出图。
