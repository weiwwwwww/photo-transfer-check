"""Offline package checks. No installation, extraction or service startup."""
from pathlib import Path
import json
import unittest
from unittest.mock import patch

import build


class PackageTest(unittest.TestCase):
    def test_rebuild_and_parse(self):
        for platform in build.ARCHES:
            with self.subTest(platform=platform):
                package = build.package(platform)
                self.assertEqual(package, build.package(platform))
                build.inspect(package, platform)
                with self.assertRaises(ValueError):
                    build.members(package[:-1])
                ctl, data = build.members(package)
                fields = build.unpack(ctl, build.HOOKS)
                self.assertIn(b'X-Local-Build: CANDIDATE', fields['control'])
                self.assertNotIn(b'@', fields['control'])
                payload = build.unpack(data, {build.PREFIX + 'bin/server.py'})
                self.assertEqual(len(fields['md5sums'].splitlines()), len(payload))
                self.assertNotIn(b'\r', payload[build.PREFIX + 'bin/server.py'])

    def test_wrong_architecture(self):
        with self.assertRaisesRegex(ValueError, 'Architecture mismatch'):
            build.inspect(build.package('x86_64'), 'aarch64')

    def test_release_uses_public_project_name_consistently(self):
        publisher = '相册迁移核对'
        repo = 'https://github.com/demo-team/photo-check'
        address = 'photos@example.org'
        with self.assertRaisesRegex(ValueError, 'display name'):
            build.package('x86_64', repo, address, 'Project\nUnexpected: field')
        package = build.package('x86_64', repo, address, publisher)
        build.inspect(package, 'x86_64')
        ctl, data = build.members(package)
        control = build.unpack(ctl, build.HOOKS)['control'].decode()
        self.assertIn(f'Maintainer: {publisher} <{address}>\n', control)
        self.assertIn(f'Homepage: {repo}\n', control)
        self.assertNotIn('X-Local-Build:', control)
        files = build.unpack(data, {build.PREFIX + 'bin/server.py'})
        config = json.loads(files[build.PREFIX + 'config.ini'])
        self.assertEqual(config['publisher'], publisher)
        lang = files[build.PREFIX + f'{build.APP}.lang'].decode()
        self.assertEqual(lang.count(f'auth = "{publisher}"'), len(build.LOCALES))

    def test_no_release_without_details(self):
        for repo, address in [
            ('', ''), ('http://github.com/a/b', 'x@a.co'),
            ('https://gitee.com/org/repo', ''),
            ('https://github.com/org/repo', 'x@example.com'),
            ('https://github.com/org/repo', 'x@a.co\nBad: injected'),
            ('https://github.com/org/repo?token=abc', 'x@a.co'),
        ]:
            with self.subTest(repo=repo), self.assertRaises(ValueError):
                build.validate_release(repo, address)

    def test_verify_detects_bad_checksum_without_writing(self):
        original = Path.read_bytes

        def read(path):
            if path.suffix == '.sha256':
                return b'bad checksum'
            if path.suffix == '.deb':
                return build.package('x86_64')
            return original(path)

        with patch('sys.argv', ['build.py', '--verify']), patch.object(Path, 'read_bytes', read), \
                patch.object(Path, 'write_bytes', side_effect=AssertionError('unexpected write')):
            with self.assertRaisesRegex(ValueError, 'SHA-256 mismatch'):
                build.main()


if __name__ == '__main__':
    unittest.main()
