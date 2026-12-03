"""Compare every question, every option and every answer to the official PDF.
Only whitespace used by the PDF layout is ignored; punctuation and numbers must match.
Requires PyMuPDF: python -m pip install pymupdf
"""
import hashlib
import json
from pathlib import Path
import re
import pymupdf

ROOT = Path(__file__).resolve().parents[1]
def compact(text):
    return re.sub(r'\s+', '', text)

def main():
    data = json.loads((ROOT/'data/questions.json').read_text(encoding='utf-8'))
    pdf = ROOT/'sources/bank-1150202.pdf'
    with pymupdf.open(pdf) as document:
        text = '\n'.join(p.get_text() for p in document)
    sections = re.split(r'第[一二三四]章\s*[^\n]+\n', text)[1:]
    assert len(sections) == 8, len(sections)
    checked = []
    for chapter in range(1,5):
        question_parts = re.split(r'(?:^|\n)\s*(\d+)\.\s*', sections[chapter-1])[1:]
        answer_pairs = re.findall(r'(\d+)\.\s*([ABCD])', sections[chapter+3])
        answers = dict(answer_pairs)
        assert len(question_parts)//2 == len(answers) == data['chapters'][chapter-1]['count']
        for number, block in zip(question_parts[::2],question_parts[1::2]):
            q = next(q for q in data['questions'] if q['id']==f'{chapter}-{number}')
            parts = re.split(r'\([ABCD]\)\s*',block)
            assert len(parts) == 5, (q['id'],parts)
            assert compact(q['text']) == compact(parts[0]), (q['id'],'question',q['text'],parts[0])
            for i,(actual,expected) in enumerate(zip(q['options'],parts[1:])):
                assert compact(actual) == compact(expected), (q['id'],f'option {i}',actual,expected)
            assert 'ABCD'[q['answer']] == answers[number], (q['id'],'answer')
            checked.append(q['id'])
    assert len(checked) == len(set(checked)) == 388
    report = {'checkedAt':data['checkedAt'],'questions':388,'options':1552,'answers':388,
              'normalization':'Ignore layout whitespace only; all other characters must match.',
              'result':'PASS','pdfSha256':hashlib.sha256(pdf.read_bytes()).hexdigest(),
              'odtSha256':data['sha256']}
    (ROOT/'data/verification.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('PASS: 388 question texts, 1,552 options and 388 answers match the official PDF.')
if __name__=='__main__':
    main()
