# 本地识别确认检查

入口：`python3 cad-visual-consistency/scripts/project_tool.py init <新项目> --name <名称> --recognition`。新目录防覆盖；默认仍保留v1.0兼容模式，不能把兼容模式check当新增识别已通过。新识别测试必须加此选项。

先冻结原始预测，核实答案后，将采用的prediction.json、answers.json置于references/recognition/。snapshot追踪这两个文件。确认记录放state/recognition-confirmation.json，不放references以免快照自引用。
该记录schema_version=1，basis包含project_id、snapshot_id、run_id、rules_version，prediction和answers各含path及sha256；issues数组每项含id、severity(critical/noncritical)、status(open/unknown/conflict/resolved)，resolved另需reviewer及证据路径数组。未知/冲突不能改成resolved来绕过检查。
approval含status(confirmed)、reviewer、confirmed_at、evidence路径数组、signature。signature由recognition_guard.signature({basis, issues})计算，仅在实际完成该版本人工核实后写入；摘要不是电子签名或身份认证。

check强制核对项目/来源快照、识别及答复文件内容哈希、问题清单和确认摘要；缺文件、内容变化、关键问题未解决、确认依据缺失不能通过。这里只检查记录形式和版本，不验证答案真伪、语义矛盾或CAD准确性，也不证明账户权限；执行者仍需图上核验。暂采用整屋保守阻断，局部放行须等产品对象依赖实现验证。
任何实际生成都先运行 `project_tool.py recognition-check <项目>` 并复核当前阶段资料与授权；该入口不要求已存在输出图。整套交付仍用 `check`，它会再次核查识别确认；识别阶段不为通过完整出图check而伪填其他阶段记录。

1.2.1 采用的 prediction.json 必须含 source_path（inputs/下原件）、source_sha256、非空 objects。每项含唯一 id、kind、page（从1起）、xy（按实际显示原页左上为原点归一化）和 evidence。无法定位的候选另列 unresolved，关键未知须加入 issues。此检查只验证最小记录，覆盖完整性仍需逐对象核对。
