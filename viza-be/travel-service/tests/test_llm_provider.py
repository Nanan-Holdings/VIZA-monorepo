from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from tools import openai_client


class LlmProviderTests(unittest.TestCase):
    def test_deepseek_is_used_when_its_key_is_set(self) -> None:
        env = {"DEEPSEEK_API_KEY": "ds-test", "OPENAI_API_KEY": "sk-test"}
        with patch.dict(os.environ, env, clear=False):
            os.environ.pop("DEEPSEEK_BASE_URL", None)
            os.environ.pop("DEEPSEEK_MODEL", None)
            client = openai_client.build_llm_client(5)
            self.assertIsNotNone(client)
            self.assertIn("api.deepseek.com", str(client.base_url))
            self.assertEqual(openai_client.llm_model("gpt-4.1"), "deepseek-chat")

    def test_openai_remains_the_fallback(self) -> None:
        with patch.dict(os.environ, {"DEEPSEEK_API_KEY": "", "OPENAI_API_KEY": "sk-test"}, clear=False):
            client = openai_client.build_llm_client(5)
            self.assertIsNotNone(client)
            self.assertIn("api.openai.com", str(client.base_url))
            self.assertEqual(openai_client.llm_model("gpt-4.1"), "gpt-4.1")
            self.assertEqual(openai_client.llm_model(), "gpt-4o-mini")

    def test_no_key_means_no_client(self) -> None:
        with patch.dict(os.environ, {"DEEPSEEK_API_KEY": "", "OPENAI_API_KEY": ""}, clear=False):
            self.assertIsNone(openai_client.build_llm_client(5))


if __name__ == "__main__":
    unittest.main()
