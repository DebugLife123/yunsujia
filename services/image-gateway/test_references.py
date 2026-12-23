import base64
from email import policy
from email.parser import BytesParser
from io import BytesIO
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from PIL import Image

import app as gateway


def png(color):
    output = BytesIO()
    Image.new("RGBA", (8, 8), color).save(output, format="PNG")
    content = output.getvalue()
    return content, "data:image/png;base64," + base64.b64encode(content).decode("ascii")


class ReferenceForwardingTests(unittest.IsolatedAsyncioTestCase):
    async def forward(self, request):
        captured = []

        def provider(http_request):
            captured.append(http_request)
            return httpx.Response(200, json={"data": [{"b64_json": "result"}]})

        client = httpx.AsyncClient(transport=httpx.MockTransport(provider))
        with patch.object(gateway.httpx, "AsyncClient", return_value=client), patch.object(gateway, "provider_url", return_value="https://provider.invalid/images/edits"), patch.object(gateway, "auth_headers", return_value={"Authorization": "Bearer test-fixture"}):
            result = await gateway.call_edit(request.image, request.mask, request)
        self.assertEqual(result, "data:image/png;base64,result")
        self.assertEqual(len(captured), 1)
        sent = captured[0]
        message = BytesParser(policy=policy.default).parsebytes(
            f'Content-Type: {sent.headers["content-type"]}\r\nMIME-Version: 1.0\r\n\r\n'.encode() + sent.content
        )
        images = [part for part in message.iter_parts() if part.get_filename()]
        fields = {part.get_param("name", header="content-disposition"): part.get_payload(decode=True).decode() for part in message.iter_parts() if not part.get_filename()}
        return images, fields

    async def test_furniture_images_reach_provider_in_order_without_a_mask(self):
        original, original_url = png("white")
        chair, chair_url = png("red")
        table, table_url = png("blue")
        request = gateway.EditRequest(image=original_url, instruction="参考家具设计房间", references=[
            {"name": "椅子", "dataUrl": chair_url},
            {"name": "桌子", "dataUrl": table_url},
        ])
        with patch.object(gateway, "create_marked_reference", side_effect=AssertionError("Furniture must not be treated as a mask")):
            images, fields = await self.forward(request)
        self.assertEqual([part.get_payload(decode=True) for part in images], [original, chair, table])
        self.assertEqual([part.get_param("name", header="content-disposition") for part in images], ["image[]"] * 3)
        self.assertIn("第2张图为补充参考图「椅子」", fields["prompt"])
        self.assertIn("第3张图为补充参考图「桌子」", fields["prompt"])
        self.assertNotIn("蓝色半透明笔迹", fields["prompt"])

    async def test_mask_and_furniture_keep_their_separate_roles(self):
        original, original_url = png("white")
        _, mask_url = png((255, 255, 255, 0))
        furniture, furniture_url = png("red")
        images, fields = await self.forward(gateway.EditRequest(image=original_url, mask=mask_url, instruction="更换目标椅子", references=[{"name": "目标家具", "dataUrl": furniture_url}]))
        self.assertEqual(len(images), 3)
        self.assertEqual(images[0].get_payload(decode=True), original)
        self.assertEqual(images[1].get_filename(), "marked-area.png")
        self.assertNotEqual(images[1].get_payload(decode=True), original)
        self.assertEqual(images[2].get_payload(decode=True), furniture)
        self.assertIn("第2张图是在原图上", fields["prompt"])
        self.assertIn("第3张图为补充参考图「目标家具」", fields["prompt"])

    async def test_generate_with_photo_preserves_additional_references(self):
        _, source = png("white")
        _, furniture = png("red")
        request = gateway.GenerateRequest(prompt="参考生图", photo=source, references=[{"name": "椅子", "dataUrl": furniture}])
        with patch.object(gateway, "configured", return_value=True), patch.object(gateway, "call_edit", new_callable=AsyncMock, return_value="result") as edit:
            self.assertEqual(await gateway.generate(request), {"dataUrl": "result"})
        edit.assert_awaited_once_with(source, None, request)
        self.assertEqual(request.references[0].data_url, furniture)


if __name__ == "__main__":
    unittest.main()
