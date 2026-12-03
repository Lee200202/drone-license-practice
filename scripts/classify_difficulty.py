"""Site estimates of learning difficulty, separate from official wording/answers.
These labels describe question types, not measured pass rates or official levels.
"""
import collections
import json
from pathlib import Path
import re

ROOT=Path(__file__).resolve().parents[1]
questions=json.loads((ROOT/'data/questions.json').read_text(encoding='utf-8'))['questions']
labels={}
for q in questions:
    text=q['text']; chapter=q['chapter']; n=q['number']
    numerical=sum(bool(re.search(r'\d|[一二三四五六七八九十百千]?[公呎架年日分度碼]|公斤|公克',o)) for o in q['options'])>=3
    negative=bool(re.search(r'何者為非|何者錯誤|不會產生|不會安裝|非常用|無直接關係|不包含',text))
    if numerical and chapter in [1,3]:
        level,reason='hard','數值、單位或法規門檻辨別'
    elif negative:
        level,reason='hard','反向題幹，需要逐項排除'
    elif chapter==2 and (n in [12,13,44,45,46,47,50,54,55,59,78,79,80,104,108,109,110,114,115,116,117,121,123,124,125] or 152<=n<=171):
        level,reason='hard','飛行條件、操縱方向或重心影響比較'
    elif chapter==3 and (n in [2,8,9,10,14,15,16,17,27,35,39,40,41,44,46,60,61,63,64,65,66,67,75,76,77,78,79,80,81]):
        level,reason='hard','氣象條件比較或報文判讀'
    elif chapter==1 and (24<=n<=28 or n in [17,65,66,67,68,69,79,80,81,82,83,84,85,86,87,88,89,90,91]):
        level,reason='hard','法規適用對象、權限或操作條件判斷'
    elif chapter==4 and (n in [8,9,10,11,19,21,34,35,38,39,43]):
        level,reason='basic','症狀、處置順序或飛行決策觀念'
    elif (chapter==1 and n<=23) or (chapter==2 and (n<=11 or 14<=n<=31 or 37<=n<=41 or n in [49,53,57,73,74,87,88,89,90,92,93,94,95,96,97,98,99,100,103,105,113,119,126,130,139,140,141,149])) or (chapter==3 and n in [1,3,4,5,6,11,12,13,18,19,20,21,22,23,25,28,30,31,32,34,36,37,42,43,45,47,51,52,53,54,55,56,57,58,68,69,70,71,72,73,74,82]) or chapter==4:
        level,reason='easy','基本定義、直接辨識或安全常識'
    else:
        level,reason='basic','單一法規、系統功能或因果觀念'
    labels[q['id']]={'level':level,'reason':reason}
data={'version':'1.0','method':'本站依題型與所需辨識條件估計，非官方分級，亦非實測答對率。',
      'levels':{'easy':'簡單','basic':'基礎','hard':'困難'},'questions':labels}
(ROOT/'data/difficulty.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(dict(collections.Counter(v['level'] for v in labels.values())))
