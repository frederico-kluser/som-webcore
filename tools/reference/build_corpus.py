"""The golden corpus of activity P-04: deterministic, every request inside the limits it claims.

A request is one question of the Decisions API with one input — what the model reads as one
sequence. The corpus contains:

  bench     the 156 questions of the T milestone (bench/spike-mobile/corpus.json), unchanged
  choice    2 to 16 options, Portuguese and English
  score     3 to 10 levels: numeric labels, descriptive labels and labels that are not numbers
  boolean   Portuguese and English
  length    total sequences from 8 to 1,024 tokens (the exact length is a target the builder hits)
  unicode   characters outside the BMP (emoji, ZWJ sequences, flags, mathematical letters, CJK
            extension B, Gothic, musical symbols) and combining marks, in prompts, options and inputs
  structured  state as compact JSON with sorted keys (dinah.py renders objects that way)
  model     requests the API never sends (empty instructions, empty input), for the model level only

Lengths are counted with the pinned tokenizer, exactly as dinah.py builds the sequence. The
generator has no randomness: the same pinned files give the same corpus, byte for byte.

    .venv/Scripts/python.exe -I tools/reference/run.py          # builds this corpus, then the oracle
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from common import NOUL_FALSE_DEFAULT, ROOT, compile_question  # noqa: E402

BENCH_CORPUS = ROOT / "bench" / "spike-mobile" / "corpus.json"
MAX_TOKENS = 1024  # the G1 range (8 to 1,024 tokens); the model accepts up to 8,192

# ----------------------------------------------------------------------------------------- texts

PT = [
    "Fui cobrado duas vezes no cartão pela mesma compra e preciso do estorno ainda hoje.",
    "O pedido chegou com a caixa amassada e o liquidificador não liga.",
    "Gostaria de remarcar a consulta com a dermatologista para a próxima semana.",
    "Meu filho está com febre de 39 graus desde ontem à noite e não quer comer.",
    "Vocês entregam no interior de Minas Gerais? Moro perto de Montes Claros.",
    "A internet cai toda noite por volta das dez e só volta de manhã.",
    "Quero cancelar a assinatura, mas o aplicativo não mostra a opção.",
    "O apartamento tem dois quartos, varanda e fica a cinco minutos do metrô.",
    "kkkk mano esse produto é muito bom, chegou rapidinho, recomendo demais",
    "Atendimento péssimo, ninguém responde no chat e o telefone só dá ocupado.",
    "Preciso da segunda via do boleto do condomínio que vence amanhã.",
    "Tomei o remédio para pressão às oito e agora estou com tontura.",
    "A nota fiscal veio com o CNPJ errado e o financeiro não aceita assim.",
    "O professor pediu o trabalho para sexta, mas a biblioteca está fechada.",
    "Comprei um tênis 42 e veio 40, quero trocar sem pagar o frete de novo.",
    "A obra do vizinho começa às seis da manhã e faz barulho o dia inteiro.",
    "Minha conta foi bloqueada depois que troquei de celular.",
    "O motorista do aplicativo foi muito educado e o carro estava limpo.",
    "Quanto tempo leva para o reembolso cair na conta depois da devolução?",
    "O exame de sangue deu colesterol alto e o médico pediu para repetir em três meses.",
    "Estou procurando uma casa com quintal para alugar perto de escolas.",
    "Esse comentário é ofensivo e deveria ser removido da página.",
    "A geladeira faz um barulho estranho e não está gelando direito.",
    "Obrigado pela ajuda de ontem, o problema foi resolvido.",
    "O voo atrasou quatro horas e perdi a conexão para Recife.",
    "A farmácia não tinha o genérico, só o remédio de marca, bem mais caro.",
    "Fiz o Pix errado para outra pessoa e preciso desfazer a transferência.",
    "O curso online travou na aula sete e não consigo emitir o certificado.",
    "Que dia lindo para um churrasco com a família no fim de semana!",
    "O síndico não respondeu sobre o vazamento na garagem.",
]

EN = [
    "I was charged twice for my last order and I need this fixed today.",
    "The package arrived with a dented box and the blender will not turn on.",
    "I would like to move my dermatology appointment to next week.",
    "My son has had a fever of 102 since last night and will not eat.",
    "Do you deliver to rural Montana? I live near Billings.",
    "The internet drops every night around ten and only comes back in the morning.",
    "I want to cancel my subscription but the app does not show the option.",
    "The flat has two bedrooms, a balcony and is five minutes from the subway.",
    "lol this thing is sooo good, arrived super fast, totally recommend",
    "Terrible service, nobody answers the chat and the phone is always busy.",
    "I need a copy of the condo fee invoice that is due tomorrow.",
    "I took my blood pressure pill at eight and now I feel dizzy.",
    "The invoice has the wrong tax number and accounting will not accept it.",
    "The teacher wants the essay by Friday but the library is closed.",
    "I ordered size 10 shoes and got size 8, I want to swap them without paying shipping again.",
    "The construction next door starts at six in the morning and is loud all day.",
    "My account was locked after I switched phones.",
    "The driver was very polite and the car was clean.",
    "How long does the refund take to reach my account after the return?",
    "My blood test showed high cholesterol and the doctor wants to repeat it in three months.",
    "I am looking for a house with a yard to rent near good schools.",
    "This comment is offensive and should be removed from the page.",
    "The fridge makes a strange noise and is not cooling properly.",
    "Thanks for the help yesterday, the problem is solved.",
    "The flight was four hours late and I missed my connection to Denver.",
    "The pharmacy did not have the generic, only the brand name, which costs a lot more.",
    "I sent a wire transfer to the wrong person and need to reverse it.",
    "The online course froze on lesson seven and I cannot download the certificate.",
    "What a beautiful day for a family barbecue this weekend!",
    "The building manager never answered about the leak in the garage.",
]

# One long list per language, cut to the first k options (k = 2..16).
CHOICE_LISTS = {
    "pt": [
        ("Qual setor deve atender esta mensagem?", [
            ("financeiro", "Cobranças, faturas, estornos e pagamentos"),
            ("entregas", "Prazos, rastreio, extravio e avarias no transporte"),
            ("suporte", "Problemas técnicos com aparelhos, aplicativos e conexão"),
            ("cadastro", "Dados da conta, senha, bloqueio e acesso"),
            ("vendas", "Dúvidas antes da compra, preços e disponibilidade"),
            ("trocas", "Troca de tamanho, cor ou produto e devoluções"),
            ("saude", "Sintomas, remédios, exames e consultas"),
            ("imoveis", "Aluguel, compra e venda de casas e apartamentos"),
            ("condominio", "Síndico, taxas, obras e áreas comuns"),
            ("educacao", "Cursos, aulas, certificados e trabalhos"),
            ("viagens", "Voos, hotéis, atrasos e conexões"),
            ("elogios", "Agradecimentos e elogios ao atendimento"),
            ("reclamacoes", "Insatisfação com o atendimento ou com a empresa"),
            ("moderacao", "Conteúdo ofensivo, spam ou impróprio"),
            ("juridico", "Contratos, processos e direitos do consumidor"),
            ("outros", "Qualquer assunto que não se encaixe nos demais"),
        ]),
        ("Qual é a emoção principal de quem escreveu?", [
            ("raiva", None), ("alegria", None), ("tristeza", None), ("medo", None),
            ("surpresa", None), ("nojo", None), ("ansiedade", None), ("gratidão", None),
            ("frustração", None), ("tédio", None), ("alívio", None), ("confusão", None),
            ("esperança", None), ("vergonha", None), ("orgulho", None), ("neutra", None),
        ]),
    ],
    "en": [
        ("Which team should handle this message?", [
            ("billing", "Charges, invoices, refunds and payments"),
            ("shipping", "Delivery times, tracking, lost or damaged parcels"),
            ("tech", "Technical problems with devices, apps and connections"),
            ("account", "Account data, password, lockouts and access"),
            ("sales", "Pre-purchase questions, prices and availability"),
            ("returns", "Size, color or product swaps and returns"),
            ("health", "Symptoms, medication, tests and appointments"),
            ("housing", "Renting, buying and selling homes"),
            ("building", "Building manager, fees, works and common areas"),
            ("education", "Courses, classes, certificates and assignments"),
            ("travel", "Flights, hotels, delays and connections"),
            ("praise", "Thanks and compliments about the service"),
            ("complaints", "Dissatisfaction with the service or the company"),
            ("moderation", "Offensive, spam or inappropriate content"),
            ("legal", "Contracts, lawsuits and consumer rights"),
            ("other", "Anything that fits none of the others"),
        ]),
        ("What is the main emotion of the writer?", [
            ("anger", None), ("joy", None), ("sadness", None), ("fear", None),
            ("surprise", None), ("disgust", None), ("anxiety", None), ("gratitude", None),
            ("frustration", None), ("boredom", None), ("relief", None), ("confusion", None),
            ("hope", None), ("shame", None), ("pride", None), ("neutral", None),
        ]),
    ],
}

SCORE_SCALES = {
    "pt": [
        ("Qual a urgência da mensagem?", "numeric"),
        ("Quão satisfeito está o cliente?", "descriptive"),
    ],
    "en": [
        ("How urgent is the message?", "numeric"),
        ("How satisfied is the customer?", "descriptive"),
    ],
}

DESCRIPTIVE = {
    "pt": ["péssimo", "muito ruim", "ruim", "fraco", "regular", "razoável", "bom", "muito bom", "ótimo", "excelente"],
    "en": ["awful", "very bad", "bad", "weak", "fair", "decent", "good", "very good", "great", "excellent"],
}

BOOLEAN_PROMPTS = {
    "pt": [
        "O cliente pede reembolso?", "A mensagem relata um problema de saúde?", "O texto é um elogio?",
        "A pessoa quer cancelar algum serviço?", "O texto contém uma pergunta?", "Há urgência no pedido?",
        "A mensagem fala de dinheiro?", "O autor está satisfeito?", "O texto menciona um prazo?",
        "A mensagem deve ser encaminhada a um humano?", "O texto é ofensivo?", "Fala de imóveis?",
        "A pessoa relata um atraso?", "O texto está em português?", "A mensagem pede uma troca?",
    ],
    "en": [
        "Does the customer ask for a refund?", "Does the message report a health problem?", "Is the text a compliment?",
        "Does the writer want to cancel a service?", "Does the text contain a question?", "Is the request urgent?",
        "Is the message about money?", "Is the writer satisfied?", "Does the text mention a deadline?",
        "Should the message go to a human?", "Is the text offensive?", "Is it about housing?",
        "Does the writer report a delay?", "Is the text written in English?", "Does the message ask for an exchange?",
    ],
}

UNICODE = [
    ("pt", "choice", "Qual emoji resume a mensagem? 🤔", "Chegou tudo certinho 😀👍🏽 obrigado!!", [("feliz", "😀 feliz"), ("bravo", "😡 bravo"), ("triste", "😢 triste")]),
    ("en", "choice", "Which flag matches the country mentioned?", "Shipping to 🇧🇷 takes two weeks, to 🇵🇹 only five days.", [("brazil", "🇧🇷"), ("portugal", "🇵🇹"), ("japan", "🇯🇵")]),
    ("pt", "boolean", "A mensagem fala de família? 👨‍👩‍👧", "Fim de semana com 👨‍👩‍👧 no sítio, o melhor programa 🏡🌳", None),
    ("en", "boolean", "Is the text written with mathematical letters?", "𝐓𝐡𝐢𝐬 𝐢𝐬 𝐛𝐨𝐥𝐝 𝐭𝐞𝐱𝐭 and 𝔣𝔯𝔞𝔨𝔱𝔲𝔯 mixed with plain words.", None),
    ("en", "choice", "Which script appears in the message?", "The label says 𠜎𠜱𠝹 in extension B characters.", [("cjk", "Chinese characters"), ("latin", "Latin letters"), ("arabic", "Arabic letters")]),
    ("en", "score", "How musical is this text?", "𝄞 𝄢 𝅘𝅥𝅮 la la la 𝄆 repeat 𝄇", None),
    ("pt", "score", "Quão positivo é o comentário? ⭐", "⭐⭐⭐⭐⭐ produto top demais 🔥🔥", [("1", "⭐"), ("2", "⭐⭐"), ("3", "⭐⭐⭐"), ("4", "⭐⭐⭐⭐"), ("5", "⭐⭐⭐⭐⭐")]),
    ("en", "boolean", "Does the text use the Gothic alphabet?", "Old words: 𐌰𐌱𐌲𐌳 written in Gothic.", None),
    ("pt", "choice", "Qual é o assunto?", "Café com pão de queijo, açaí e acarajé na feira de São João.", [("comida", "Comida e bebida típicas"), ("transporte", "Ônibus e metrô"), ("saúde", "Remédios e consultas")]),
    ("pt", "boolean", "O texto tem acentos combinados?", "Café e pão com manteiga, é o que eu quero.", None),
    ("en", "choice", "What does the emoji sequence describe?", "🧑🏽‍💻 working late again ☕☕☕", [("work", "👩‍💻 work"), ("sport", "⚽ sport"), ("sleep", "😴 sleep")]),
    ("pt", "score", "Quão urgente é? 🚨", "🚨🚨 vazamento de gás no prédio, evacuem 🚨🚨", None),
]

# ------------------------------------------------------------------------------------- builder


class Tokens:
    """dinah.py's sequence length for one request, with the pinned tokenizer."""

    def __init__(self, directory: Path):
        from transformers import AutoTokenizer  # noqa: PLC0415 - only the builder needs it

        self.tokenizer = AutoTokenizer.from_pretrained(str(directory))

    def ids(self, text: str) -> list[int]:
        text = text.strip()
        return self.tokenizer(text, add_special_tokens=False)["input_ids"] if text else []

    def length(self, question: dict, text: str) -> int:
        compiled = compile_question(question)
        n = 1 + len(self.ids(question["prompt"])) + 1 + len(self.ids(text)) + 1
        return n + sum(1 + len(self.ids(t)) for t in compiled["texts"])


def options_of(pairs):
    return [{"label": label, **({"description": d} if d else {})} for label, d in pairs]


def request(rid, lang, kind, prompt, text, options=None, tags=(), api_valid=True):
    question = {"id": rid.replace("/", "_"), "type": kind, "prompt": prompt}
    if options is not None:
        question["options"] = options
    return {"id": rid, "lang": lang, "tags": sorted(set([kind, *tags])), "apiValid": api_valid, "question": question, "input": text}


def bench_requests():
    corpus = json.loads(BENCH_CORPUS.read_text(encoding="utf-8"))
    out = []
    for item in corpus["items"]:
        for q in corpus["schemas"][item["schema"]]["questions"]:
            rid = f"bench/{item['id']}/{q['id']}"
            out.append({"id": rid, "lang": item["lang"], "tags": sorted({"bench", q["type"]}), "apiValid": True, "question": dict(q), "input": item["input"]})
    return out


def choice_requests():
    out = []
    for k in range(2, 17):
        for lang in ("pt", "en"):
            for li, (prompt, pairs) in enumerate(CHOICE_LISTS[lang]):
                text = (PT if lang == "pt" else EN)[(3 * k + 7 * li) % 30]
                out.append(request(f"choice/k{k:02d}/{lang}/{li}", lang, "choice", prompt, text, options_of(pairs[:k]), (f"k{k}",)))
    return out


def score_requests():
    out = []
    for n in range(3, 11):
        for lang in ("pt", "en"):
            texts = PT if lang == "pt" else EN
            for si, (prompt, style) in enumerate(SCORE_SCALES[lang]):
                text = texts[(5 * n + 11 * si + (lang == "en")) % 30]
                if style == "numeric":
                    options = [{"label": str(i)} for i in range(1, n + 1)]
                else:
                    words = DESCRIPTIVE[lang]
                    picks = [words[round(i * (len(words) - 1) / (n - 1))] for i in range(n)]
                    options = [{"label": w} for w in picks]
                out.append(request(f"score/n{n:02d}/{lang}/{style}", lang, "score", prompt, text, options, (f"n{n}", style)))
    # Labels that are numbers, but not 1..n: zero-based, negative and decimal values.
    out.append(request("score/values/pt/zero-based", "pt", "score", "De 0 a 4, qual a gravidade?", PT[3], [{"label": str(i)} for i in range(5)], ("values",)))
    out.append(request("score/values/en/signed", "en", "score", "From -2 to 2, how negative or positive is it?", EN[9], [{"label": s} for s in ("-2", "-1", "0", "1", "2")], ("values",)))
    out.append(request("score/values/en/decimal", "en", "score", "Rate the delivery from 0.5 to 2.5.", EN[1], [{"label": s} for s in ("0.5", "1.0", "1.5", "2.0", "2.5")], ("values",)))
    out.append(request("score/default/pt", "pt", "score", "De 1 (baixa) a 5 (alta), qual a urgência?", PT[0], None, ("default-levels",)))
    return out


def boolean_requests():
    out = []
    for lang in ("pt", "en"):
        texts = PT if lang == "pt" else EN
        for i, prompt in enumerate(BOOLEAN_PROMPTS[lang]):
            out.append(request(f"boolean/{lang}/{i:02d}", lang, "boolean", prompt, texts[(2 * i + 1) % 30]))
    return out


def fill_to(tokens: Tokens, question: dict, pool: list[str], target: int, start: int) -> str:
    """An input that makes the whole sequence exactly `target` tokens, when the tokenizer allows."""
    sentences = []
    i = start
    while True:
        candidate = " ".join(sentences + [pool[i % len(pool)]])
        if tokens.length(question, candidate) > target:
            break
        sentences.append(pool[i % len(pool)])
        i += 1
    text = " ".join(sentences)
    for word in ("ok", "e", "a", "o", "the", "and", "is", "x"):
        while True:
            candidate = (text + " " + word).strip()
            if tokens.length(question, candidate) > target:
                break
            text = candidate
        if tokens.length(question, text) == target:
            break
    return text


def length_requests(tokens: Tokens):
    out = []
    targets = [16, 24, 32, 48, 64, 96, 128, 160, 192, 256, 320, 384, 448, 512, 640, 768, 896, 960, 1000, 1024]
    kinds = ["boolean", "choice", "score"]
    for ti, target in enumerate(targets):
        for lang in ("pt", "en"):
            kind = kinds[(ti + (lang == "en")) % 3]
            if kind == "boolean":
                question = {"id": "q", "type": "boolean", "prompt": BOOLEAN_PROMPTS[lang][ti % 15]}
            elif kind == "choice":
                prompt, pairs = CHOICE_LISTS[lang][0]
                question = {"id": "q", "type": "choice", "prompt": prompt, "options": options_of(pairs[:4])}
            else:
                question = {"id": "q", "type": "score", "prompt": SCORE_SCALES[lang][0][0]}
            if tokens.length(question, "") >= target:
                # The question alone is longer than the target: the smallest choice question instead.
                yes, no = ("sim", "não") if lang == "pt" else ("yes", "no")
                kind = "choice"
                question = {"id": "q", "type": "choice", "prompt": "Ok?", "options": [{"label": yes}, {"label": no}]}
            text = fill_to(tokens, question, PT if lang == "pt" else EN, target, ti)
            rid = f"length/t{target:04d}/{lang}"
            out.append(request(rid, lang, kind, question["prompt"], text, question.get("options"), (f"t{target}", "long" if target >= 256 else "short")))
    return out


def unicode_requests():
    out = []
    for i, (lang, kind, prompt, text, pairs) in enumerate(UNICODE):
        options = options_of(pairs) if pairs else None
        out.append(request(f"unicode/{i:02d}/{lang}", lang, kind, prompt, text, options, ("unicode",)))
    return out


def structured_requests():
    """State as compact JSON with sorted keys, as dinah.py renders objects (METHODOLOGY §6, golden corpus)."""
    import json as _json

    def state(obj):
        return _json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))

    out = []
    order = {"cliente": "Ana", "pedido": 48213, "itens": [{"sku": "LQ-200", "qtd": 1}], "status": "entregue com avaria", "valor": 349.9}
    out.append(request("structured/pt/pedido", "pt", "choice", "Qual setor deve atender este pedido?", state(order), options_of(CHOICE_LISTS["pt"][0][1][:4]), ("structured",)))
    out.append(request("structured/pt/urgencia", "pt", "score", "De 1 (baixa) a 5 (alta), qual a urgência deste chamado?", state({"chamado": 77, "texto": "sem luz desde ontem", "idoso_em_casa": True}), None, ("structured",)))
    ticket = {"customer": "Bob", "plan": "pro", "messages": ["app crashes on login", "still broken after update"], "days_open": 6}
    out.append(request("structured/en/ticket", "en", "boolean", "Is the customer likely to cancel?", state(ticket), None, ("structured",)))
    out.append(request("structured/en/listing", "en", "choice", "Which team should handle this message?", state({"listing": "2br flat", "issue": "leak in garage", "manager_replied": False}), options_of(CHOICE_LISTS["en"][0][1][:9]), ("structured",)))
    return out


def model_level_requests():
    """Requests the Decisions API rejects (blank prompt or input) but the model format accepts."""
    out = []
    pairs = CHOICE_LISTS["pt"][0][1]
    out.append(request("model/empty-instructions/pt", "pt", "choice", "", PT[1], options_of(pairs[:3]), ("empty-instructions",), False))
    out.append(request("model/empty-instructions/en", "en", "choice", "", EN[1], options_of(CHOICE_LISTS["en"][0][1][:3]), ("empty-instructions",), False))
    out.append(request("model/empty-instructions/score", "en", "score", "", EN[9], None, ("empty-instructions",), False))
    out.append(request("model/empty-input/pt", "pt", "choice", "Sim ou não?", "", [{"label": "sim"}, {"label": "não"}], ("empty-input",), False))
    out.append(request("model/empty-input/en", "en", "boolean", "Is it raining?", "", None, ("empty-input",), False))
    out.append(request("model/minimal", "en", "choice", "Ok", "", [{"label": "a"}, {"label": "b"}], ("empty-input", "minimal"), False))
    return out


def build(directory: Path) -> dict:
    tokens = Tokens(directory)
    requests = bench_requests() + choice_requests() + score_requests() + boolean_requests() + length_requests(tokens) + unicode_requests() + structured_requests() + model_level_requests()
    seen = set()
    for r in requests:
        if r["id"] in seen:
            raise ValueError(f"duplicate request id {r['id']}")
        seen.add(r["id"])
        r["tokens"] = tokens.length(r["question"], r["input"])
        if r["tokens"] > MAX_TOKENS:
            raise ValueError(f"{r['id']} needs {r['tokens']} tokens, above {MAX_TOKENS}")
    return {
        "kind": "ts-ettin-golden-corpus",
        "version": 1,
        "description": "Golden corpus of activity P-04: one Decisions API question with one input per request. "
                       "apiValid=false marks requests that only the model format accepts (blank prompt or input). "
                       "tokens = the whole sequence as dinah.py builds it. Built by tools/reference/build_corpus.py.",
        "noulFalseDefault": NOUL_FALSE_DEFAULT,
        "maxTokens": MAX_TOKENS,
        "requests": requests,
    }
