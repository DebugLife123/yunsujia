import json
import unittest

import test_provider_flow as fixtures


class ScopedQuestions(unittest.TestCase):
    def setUp(self):
        self.flow = fixtures.ProviderFlow()
        self.flow.setUp()
        self.addCleanup(self.flow.doCleanups)
        self.record = self.flow.f
        self.issues = self.record.data["issues"]
        self.issues[0].update(page=1, legend_ref="L1 near title", symbol_key="D2",
                              xy=[0.2,0.3], impact="开口类别")
        self.issues.append(dict(self.issues[0], id="q2", location="第1页右侧", xy=[0.7,0.4]))
        self.persist()

    def persist(self):
        self.record.sign()
        self.record.save()

    def query(self):
        code, data = self.flow.cmd("provider-questions", "--cards")
        self.assertEqual(code, 0, data)
        return data

    def answer(self, members, **override):
        basis = self.record.data["basis"]
        tool = fixtures.previous.fixtures.tool
        reply = dict(status="confirmed", provider_ref="fixture-submitter", meaning="fixture symbol",
                     basis="provider selected listed positions", project_id=self.record.p["project_id"],
                     source_sha256=tool.digest_file(self.record.f.root/"inputs/fixture.pdf"),
                     run_id=basis["run_id"], members=[{k:p[k] for k in ("issue_id","anchor")} for p in members])
        reply.update(override)
        path = self.record.f.write("references/recognition/answers.json",
                                   json.dumps({"card_replies":[reply]}))
        basis["answers"]["sha256"] = tool.digest_file(path)
        basis["snapshot_id"] = tool.current_manifest(self.record.f.root,self.record.p)["snapshot_id"]
        self.persist()

    def test_explicitly_checked_positions_wait_for_review_and_gate(self):
        cards = self.query()["cards"]
        self.assertEqual(len(cards),1)
        self.answer(cards[0]["positions"])
        data = self.query()
        self.assertEqual(data["cards"],[])
        self.assertEqual(data["awaiting_review"],["q1","q2"])
        self.assertEqual(self.flow.cmd("recognition-check")[0],2)
        for issue in self.issues:
            issue.update(status="resolved", reviewer="fixture", evidence=["evidence/review.txt"])
        self.persist()
        self.assertEqual(self.flow.cmd("recognition-check")[0],0)

    def test_partial_selection_leaves_second_open(self):
        self.answer(self.query()["cards"][0]["positions"][:1])
        data = self.query()
        self.assertEqual(data["awaiting_review"],["q1"])
        self.assertEqual(data["cards"][0]["positions"][0]["issue_id"],"q2")

    def test_conflict_other_page_or_different_legend_are_separate(self):
        for patch in [dict(status="conflict"),dict(page=2),dict(legend_ref="L2"),
                      dict(symbol_key="D3"),dict(observation="other"),dict(impact="不同问题")]:
            before = self.issues[1].copy()
            self.issues[1].update(patch)
            self.persist()
            self.assertEqual(len(self.query()["cards"]),2)
            self.issues[1] = before

    def test_other_project_or_run_cannot_answer(self):
        members = self.query()["cards"][0]["positions"]
        for patch in [dict(project_id="other"),dict(source_sha256="other")]:
            self.answer(members, **patch)
            self.assertEqual(len(self.query()["cards"][0]["positions"]),2)
            self.assertEqual(self.flow.cmd("recognition-check")[0],2)

    def test_changed_evidence_or_new_point_requires_review(self):
        self.answer(self.query()["cards"][0]["positions"])
        self.issues.append(dict(self.issues[0], id="q3", location="厨房"))
        self.persist()
        self.assertEqual(self.query()["awaiting_review"], ["q1","q2"])
        self.issues[1]["xy"] = [0.4,0.4]
        self.persist()
        self.assertEqual(self.query()["awaiting_review"], [])

    def test_missing_location_returns_to_internal_review(self):
        del self.issues[1]["location"]
        self.persist()
        self.assertEqual(self.query()["needs_location"],["q2"])
        self.assertEqual(self.flow.cmd("recognition-check")[0],2)

    def test_changed_source_cannot_show_old_cards(self):
        self.record.f.write("inputs/fixture.pdf","changed source")
        self.assertEqual(self.flow.cmd("provider-questions","--cards")[0],1)


    def test_unclassified_single_symbol_can_be_answered(self):
        del self.issues[0]["symbol_key"]
        self.persist()
        data = self.query()
        self.assertEqual(data["basis"]["project_id"], self.record.p["project_id"])
        self.answer(data["cards"][0]["positions"])
        self.assertEqual(self.query()["awaiting_review"], ["q1"])

    def test_grouped_answer_survives_stage_filter(self):
        self.record.p["requested_outputs"]["rooms"] = ["Living"]
        self.record.f.save(self.record.p)
        self.issues[1].update(required_for=["room:Living"], defer_reason="outside current view")
        self.persist()
        self.answer(self.query()["cards"][0]["positions"])
        for issue in self.issues:
            issue.update(status="resolved", reviewer="fixture", evidence=["evidence/review.txt"])
        self.persist()
        data = self.flow.cmd("provider-questions", "--cards", "--stage", "birdseye")[1]
        self.assertEqual(data["cards"], [])
        self.assertEqual(self.flow.cmd("recognition-check","--stage","birdseye")[0], 0)

    def test_prior_anchored_reply_goes_to_internal_review(self):
        self.answer(self.query()["cards"][0]["positions"], run_id="old-run")
        self.assertEqual(self.query()["cards"], [])
        self.assertEqual(self.query()["awaiting_review"], ["q1","q2"])
        self.assertEqual(self.flow.cmd("recognition-check")[0],2)

    def test_guided_options_and_free_text_on_both_interfaces(self):
        self.issues[0].update(options=["固定窗","推拉窗","暂不确定","其他"],recommended_option="推拉窗",
                              recommendation_basis="本页图例 L1 的轨道标识")
        self.persist()
        for role in ("designer","customer"):
            for args in [[],["--cards"]]:
                data=self.flow.cmd("provider-questions","--role",role,*args)[1]
                q=data["cards"][0]["positions"][0] if args else data["questions"][0]
                self.assertEqual(q["options"],["推拉窗","固定窗","暂不确定",q["free_text_option"]])
                self.assertEqual(q["recommended_option"],"推拉窗")
                self.assertIn("L1",q["recommendation_basis"])
        del self.issues[0]["recommendation_basis"]
        self.persist()
        q=self.query()["cards"][0]["positions"][0]
        self.assertIn("图例",q["options"][0])
        self.assertEqual(q["options"][-1],q["free_text_option"])

    def test_non_answers_do_not_unlock_generation(self):
        members=self.query()["cards"][0]["positions"]
        for meaning in ["暂不确定",members[0]["free_text_option"],members[0]["recommended_option"],"  "]:
            self.answer(members,meaning=meaning)
            self.assertTrue(self.query()["cards"])
            self.assertEqual(self.flow.cmd("recognition-check")[0],2)

    def test_uncertain_reply_even_when_labeled_confirmed(self):
        members=self.query()["cards"][0]["positions"]
        for meaning in ("好像是推拉门，你先做","可能是窗","推拉门？","not sure"):
            self.answer(members,meaning=meaning)
            self.assertTrue(self.query()["cards"])
            self.assertEqual(self.flow.cmd("recognition-check")[0],2)

    def test_answer_to_current_conflict_waits_for_internal_review(self):
        self.issues[0].update(status="conflict", reason="平面和立面的洞口画法不同")
        self.persist()
        card = next(c for c in self.query()["cards"] if c["positions"][0]["issue_id"] == "q1")
        self.answer(card["positions"], meaning="保留敞口，详见同版变更说明")
        data = self.query()
        self.assertEqual(data["awaiting_review"], ["q1"])
        self.assertEqual([p["issue_id"] for c in data["cards"] for p in c["positions"]], ["q2"])
        self.assertEqual(self.flow.cmd("recognition-check")[0],2)
        self.issues[0].update(status="resolved", reviewer="fixture", evidence=["evidence/review.txt"])
        self.persist()
        self.assertNotIn("q1", self.query()["awaiting_review"])

    def test_contradictory_confirmed_meanings_still_block(self):
        card = self.query()["cards"][0]
        self.answer(card["positions"][:1])
        basis = self.record.data["basis"]
        path = self.record.f.root/basis["answers"]["path"]
        answers = json.loads(path.read_text())
        answers["card_replies"].append(dict(answers["card_replies"][0],meaning="不同的答复"))
        path.write_text(json.dumps(answers))
        tool=fixtures.previous.fixtures.tool
        basis["answers"]["sha256"]=tool.digest_file(path)
        basis["snapshot_id"]=tool.current_manifest(self.record.f.root,self.record.p)["snapshot_id"]
        self.persist()
        self.assertIn("q1",[p["issue_id"] for c in self.query()["cards"] for p in c["positions"]])
        self.assertEqual(self.flow.cmd("recognition-check")[0],2)
