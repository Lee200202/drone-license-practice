"""Rebuild the question bank from the unmodified official ODT; no third-party data."""
import collections
import hashlib
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET
import zipfile

ROOT = Path(__file__).resolve().parents[1]
NS = {'text': 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
      'office': 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
      'table': 'urn:oasis:names:tc:opendocument:xmlns:table:1.0'}

def content(node):
    result = node.text or ''
    for child in node:
        tag = child.tag.split('}')[-1]
        if tag == 's':
            result += ' ' * int(child.get('{%s}c' % NS['text'], '1'))
        elif tag in ('tab', 'line-break'):
            result += ' '
        else:
            result += content(child)
        result += child.tail or ''
    return result.strip()

def main():
    source = ROOT / 'sources/bank-1150202.odt'
    with zipfile.ZipFile(source) as z:
        tree = ET.fromstring(z.read('content.xml'))
    body = tree.find('office:body/office:text', NS)
    questions, chapters, answers = [], [], []
    current = None
    for element in body:
        tag = element.tag.split('}')[-1]
        value = content(element)
        if tag == 'h':
            if value.endswith('答案'):
                current = None
            else:
                chapters.append({'id': len(chapters)+1, 'title': re.sub(r'^第.章', '', value)})
        elif tag == 'list' and len(chapters) <= 4 and value:
            assert current is None or len(current['options']) == 4
            number = sum(q['chapter'] == len(chapters) for q in questions) + 1
            current = {'id': f'{len(chapters)}-{number}', 'chapter': len(chapters),
                       'number': number, 'text': value, 'options': []}
            questions.append(current)
        elif tag == 'p' and re.match(r'^\([ABCD]\)', value) and current is not None:
            assert value[1] == 'ABCD'[len(current['options'])]
            current['options'].append(value[3:].strip())
        elif tag == 'table':
            answers.extend(content(p) for p in element.findall('.//text:p', NS) if content(p))
    assert len(questions) == len(answers) == 388, (len(questions), len(answers))
    assert collections.Counter(q['chapter'] for q in questions) == {1:91,2:172,3:82,4:43}
    for q, answer in zip(questions, answers):
        assert len(q['options']) == 4 and answer in 'ABCD' and len(answer) == 1
        q['answer'] = 'ABCD'.index(answer)
    for chapter in chapters:
        chapter['count'] = sum(q['chapter'] == chapter['id'] for q in questions)
    data = {'version':'115.02.02', 'publishedAt':'2026-02-02', 'checkedAt':'2026-12-03',
            'source':'https://www.caa.gov.tw/Article.aspx?a=3833&lang=1',
            'exam':{'minutes':30,'count':20,'pointsEach':5,'passScore':80},
            'chapters':chapters,'questions':questions,
            'sha256': hashlib.sha256(source.read_bytes()).hexdigest()}
    (ROOT/'data').mkdir(exist_ok=True)
    (ROOT/'data/questions.json').write_text(json.dumps(data, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print(f'Imported {len(questions)} questions; chapter counts: {[c["count"] for c in chapters]}')

if __name__ == '__main__':
    main()
