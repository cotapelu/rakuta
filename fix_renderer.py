lines = open('src/extensions/renderers/team-ops-renderer.ts').readlines()
new_lines = []
skip_until = -1
for i, line in enumerate(lines):
    if i < skip_until:
        continue
    # Skip import line (line 9, index 8)
    if i == 8:
        skip_until = i + 1
        continue
    # Skip MAX_MESSAGES_DISPLAY, MAX_MESSAGE_PREVIEW, MAX_VALUE_PREVIEW (lines 13-15, 0-indexed 12-14)
    if i >= 13 and i <= 14:
        skip_until = i + 1
        continue
    new_lines.append(line)
open('src/extensions/renderers/team-ops-renderer.ts', 'w').writelines(new_lines)
print(f'Done. Remaining lines: {len(new_lines)}')
PYEOF
python3 /home/quangtynu/Qcoder/rakuta/fix_renderer.py