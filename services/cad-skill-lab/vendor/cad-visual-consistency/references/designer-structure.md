# 面向多位设计师的本机候选流程
以当前项目客户的图纸、版本和风格简报为依据。风格图写入该项目私有参考目录；登记来源、色调、材料、家具、照明、适用房间、确认状态。设计师显式选择长期保存的风格标签和交付偏好可预填；不同项目可覆盖，无须重复询问已确认偏好。当前客户参考图和设计师默认冲突时展示一次当前选择。原图结构始终由当前项目决定。
本地预填命令 project_tool.py designer-defaults <项目> --owner <当前设计师>。state/design-brief.json 含 schema_version:1、owner、project_id、preferences；可选 state/designer-defaults.json 含 schema_version:1、owner、reuse_enabled、preferences。允许的键是 delivery_format、annotation_language、review_detail、style_tags。风格标签只作可编辑建议。打开新项目时只能从同一设计师已选择保存的偏好构建文件，不复制前一个项目简报。上线时 owner 必须来自服务端已认证会话，授权通过后才加载记录；此本地接口只核对上下文。
结构逐页按区域巡检。room 有图上标记；wall 的 path 为显示原页归一化坐标点列，曲边可保留折线近似及疑点。door、window 含位置、wall_id、两侧空间 sides（室外写 outside，未知保留未决）。墙轴穿过洞口，校验开口与墙线的归一化距离0.012，仅作浮空排查；不证明工程尺寸或正确所属墙。一个窗组先按可见连续开口登记，无法辨认窗扇时不拆分。
冻结首次预测后由审阅者对原图独立清点，不能由预测自动填写真值。答案文件中的 inventory_review 含 scope（整屋完成后 whole_plan）、reviewer、expected（room/wall/door/window 四类稳定ID清单）；门窗确认为零须写 absence_evidence。仅核查局部则记 partial，器件未决时保留问题。新建 --recognition 项目默认启用；旧项目原记录继续按其版本读取，若用于v1.3整屋审查，先建立新项目并重新确认。已有核实记录不可借用。
设计师确认的错例只保存在相应项目。跨设计师共享先取得可复用授权并移除原图、参考图、客户名、账号及独有平面。提交通用规则时带适用条件、反例、回退版本、旧例回归和未用于调试的独立户型结果；有退化则保持候选。每轮保留输入、首次预测、人工纠正和实际生成验收。结构与风格分别统计，未生成或未经核实填未测。
