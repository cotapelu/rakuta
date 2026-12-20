lines = open('src/extensions/renderers/team-ops-renderer.ts').readlines()
new_lines = []
skip_until = -1
for i, line in enumerate(lines):
    if i < skip_until:
        continue
    # Remove import Theme line (index 8)
    if i == 8:
        skip_until = i + 1
        continue
    # Remove MAX_AGENT_TASK_PREVIEW (line 13, index 12)
    if i == 12:
        skip_until = i + 1
        continue
    # Remove TeamMessageEntry interface (lines 53-56, 0-indexed 52-55)
    if i >= 52 and i <= 55:
        skip_until = i + 1
        continue
    # Remove RendererMessage interface (lines 69-72, 0-indexed 68-71)
    if i >= 68 and i <= 71:
        skip_until = i + 1
        continue
    # Remove renderGetTeamStatus function (lines 72-81, 0-indexed 71-80)
    if i >= 71 and i <= 80:
        skip_until = i + 1
        continue
    new_lines.append(line)
open('src/extensions/renderers/team-ops-renderer.ts', 'w').writelines(new_lines)
print(f'Done. Remaining lines: {len(new_lines)}')
PYEOF
python3 /home/quangtynu/Qcoder/rakuta/fix_renderer2.py