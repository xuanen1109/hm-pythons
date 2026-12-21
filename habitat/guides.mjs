// 棲所 HABITAT 前台「飼養知識」（T-0069）。客人打開文章時，index.html 才用 import() 讀這個檔。
// 網址 #guide/<slug> 會直接打開那篇，可以用 LINE 傳給客人。
//
// 改文章的規則（tests/habitat-guides.test.mjs 會檢查）：
// - 三種語言的結構要一樣：同樣幾段，每段同樣幾句、幾條、幾列。
// - 中文寫到的數字，英文、日文同一段裡也要有（溫度、天數這些寫錯會出事）。
// - 標題 t 和說明 d 要和 index.html 的 STR.guides.a1～d3 一樣（首頁列表用的是那邊）。
// 每段可以有：h 小標、p 段落、spec 數字表（[項目, 數值]）、ul 清單、n 附註、link [首頁區塊, 連結文字]。
// link 連到的區塊沒顯示時（例如沒有用品），前台就不放這個連結。

export const GUIDE_SLUGS = ['basics', 'morphs', 'first-week'];

export const GUIDES = {
  zh: [
    {
      t: "球蟒新手入門：飼養箱、溫度和濕度",
      d: "第一次養球蟒要準備的東西，一次整理。",
      blocks: [
        { h: "先準備好這些", p: ["蛇到家前兩三天就把環境架好，溫度和濕度穩定了再接牠回來。"], ul: [
          "飼養箱：蓋子要能扣緊，球蟒很會鑽縫。",
          "加熱墊或加熱板，一定要接溫控器。",
          "電子溫度計和濕度計。",
          "躲避屋兩個，熱的一頭、涼的一頭各一個。",
          "水盆：大到牠能整條泡進去，又不容易打翻。",
          "底材：白楊木屑、椰土或樹皮碎都可以；松木、雪松這類有香味的木屑不要用。"
        ] },
        { h: "飼養箱多大", p: [
          "小蛇用 40～60 公分長的箱子就夠了。箱子太大、太空，牠反而緊張、不肯吃。",
          "成蛇用 90～120 公分長的箱子；母蛇長得比公蛇大，盡量用大一點的。一箱只養一隻，球蟒不需要伴。"
        ] },
        { h: "溫度", p: ["球蟒靠環境來調節體溫，所以飼養箱要一頭熱、一頭涼，讓牠自己選。"],
          spec: [["熱的一頭（地面）", "31～33 °C"], ["涼的一頭", "25～27 °C"], ["晚上", "不要低於 22 °C"]],
          ul: [
            "加熱一定要接溫控器，沒接容易過熱，把蛇燙傷。",
            "溫度計的探頭放在牠趴的地面量，不是量空氣。",
            "夏天沒開冷氣的房間常常超過 32 °C，加熱可以調低或關掉；箱內超過 35 °C 就有危險。",
            "寒流來時，確認熱的一頭還有到溫度。"
          ] },
        { h: "濕度", p: ["平常保持 50～60%。快蛻皮時眼睛會變霧、身體顏色變暗，這時提高到 65～70%，皮比較容易一次蛻完整。"], ul: [
          "水盆大一點，濕度比較穩。",
          "加一個保濕躲避屋，裡面放擠乾的濕水苔。",
          "底材不要一直濕濕的。長期又悶又濕，容易皮膚發炎或呼吸道感染。"
        ] },
        { h: "躲避屋和水", p: [
          "躲避屋大小剛好就好，牠盤起來時身體碰得到四周，最有安全感。熱、涼兩頭各放一個，牠就不必為了躲起來，待在太熱或太冷的地方。",
          "水每天換，水盆髒了就刷。牠如果一直泡在水裡，可能是太熱，或身上有蟎，要檢查一下。"
        ] },
        { h: "餵食", p: ["用冷凍鼠，完全退冰、用溫水回溫到摸起來溫溫的再餵，不要用微波爐。鼠的大小，大約跟牠身體最粗的地方一樣寬。"],
          spec: [["小蛇（500 g 以下）", "5～7 天一次"], ["500～1,500 g", "7～10 天一次"], ["成蛇（1,500 g 以上）", "10～14 天一次"]] },
        { link: ["#supplies", "飼養箱、躲避屋、加熱和溫控用品，可以到「飼育用品」看看。"] }
      ]
    },
    {
      t: "看懂基因名稱：Banana、Pied、Clown",
      d: "常見基因的外觀差異和遺傳方式。",
      blocks: [
        { p: ["球蟒的名字，通常就是牠身上看得出來的基因。像「Banana Pied」，就是同時看得出 Banana 和 Pied 兩種基因；什麼基因都沒有的叫 Normal（原色）。"] },
        { h: "三種遺傳方式", p: ["基因怎麼傳給下一代，大致分成三種："], ul: [
          "隱性：要從爸媽各拿到一份才看得出來，例如 Pied、Clown、Albino。只有一份的看起來是普通球蟒，叫「帶因」（het）。",
          "不完全顯性（常被叫做共顯性）：有一份就看得出來，例如 Banana、Pastel、Mojave。有兩份會變成外觀更明顯的「Super」，例如 Super Banana。",
          "顯性：有一份就看得出來，有兩份看起來也一樣，例如 Pinstripe。"
        ] },
        { h: "Banana", p: [
          "不完全顯性。小時候是淡紫色的底、配黃色花紋，長大後身上會慢慢冒出黑色小斑點。這是 Banana 本來的樣子，不是生病。",
          "Banana 公蛇還分兩種：一種生出來的 Banana 寶寶大多是公的，另一種大多是母的（英文叫 male maker、female maker）。買來繁殖的話，可以先問清楚。"
        ] },
        { h: "Pied（斑白）", p: [
          "隱性。身上有大片白色，白色的地方沒有花紋。白色多寡每隻差很多，從只有一點白到幾乎全白都有，白色越多的通常價格越高。",
          "要兩份基因才看得出來。帶一份的（het Pied）看起來就是普通球蟒，但能把 Pied 傳給下一代。"
        ] },
        { h: "Clown（小丑）", p: [
          "隱性。花紋變少，背上常有一條寬的背線，頭上有像淚滴的花紋，顏色偏金黃或咖啡色。",
          "和 Pied 一樣要兩份才看得出來，帶一份的看起來是普通球蟒。"
        ] },
        { h: "「帶因」和「66% 帶因」", p: [
          "名字裡的 het（帶因），表示牠帶一份隱性基因，外觀看不出來。例如「Banana het Pied」：看得出 Banana，另外帶一份 Pied。寫「100% het」的，是從爸媽的組合確定一定帶。",
          "「66% het」「50% het」是機率：爸媽的組合讓牠有這個機會帶因，但還沒確認。要確認，只能等牠長大繁殖，看寶寶有沒有出現。"
        ] },
        { h: "配對會生出什麼", p: ["幾個常見的例子："],
          spec: [
            ["Banana × Normal", "一半 Banana，一半 Normal"],
            ["Banana × Banana", "1/4 Super Banana、1/2 Banana、1/4 Normal"],
            ["Pied × Normal", "全部是 het Pied，看起來都是 Normal"],
            ["het Pied × het Pied", "1/4 Pied；其他看起來是 Normal 的，有 66% 機率帶因"],
            ["Pied × het Pied", "一半 Pied，一半 het Pied"]
          ],
          n: "比例是機率，一窩生出來不一定剛好照這個比例。" },
        { link: ["#arrivals", "到現貨個體看看實際的樣子"] }
      ]
    },
    {
      t: "到貨後第一週要注意什麼",
      d: "先讓牠安靜適應環境，再開始餵食。",
      blocks: [
        { h: "到貨前", ul: [
          "提前兩三天把飼養箱架好、加熱打開，確認溫度和濕度都穩定。",
          "箱子放在安靜、不常有人走動的地方，避開冷氣直吹和太陽直射。",
          "可以先用 LINE 問我們牠在店裡吃什麼、多大的鼠、多久吃一次，照原本的習慣最容易接上。"
        ] },
        { h: "到貨當天", ul: [
          "收到就打開看看牠：精神好、眼睛清楚、呼吸安靜，嘴巴沒有泡泡。",
          "看看眼睛周圍、下巴和身上，有沒有會動的小黑點或小紅點，那可能是蟎。",
          "有任何狀況，先拍照或錄影，照購買須知的到貨保證聯絡我們。",
          "直接放進準備好的飼養箱，水盆裝好水，然後讓牠自己待著。"
        ], link: ["#buy", "看購買須知的到貨保證"] },
        { h: "第一週", ul: [
          "先不要拿出來玩，讓牠熟悉新環境，大約一週。",
          "先不要餵，給牠時間適應。",
          "每天看一下溫度和水，其他時間盡量不要打擾。",
          "牠一直躲著不出來，是正常的。"
        ] },
        { h: "第一次餵食", p: [
          "大約一週後再餵。在傍晚或晚上餵，冷凍鼠完全退冰、回溫到摸起來溫溫的，用夾子夾著，在牠面前輕輕晃。",
          "沒吃不要一直試，把鼠拿出來，過 5～7 天再試。吃完後兩天內不要拿牠，以免吐出來。"
        ] },
        { h: "不吃怎麼辦", p: [
          "球蟒換環境後不吃很常見，幾次不吃不用緊張。先確認溫度、濕度對不對，躲避屋夠不夠，箱子是不是放在太吵的地方。",
          "每週秤一次體重。體重沒有明顯下降就繼續觀察；體重掉得快，或小蛇連續三、四週都不吃，用 LINE 問我們。"
        ] },
        { h: "家裡還有其他爬蟲的話", p: ["新來的先隔離至少 30 天，可以的話 60～90 天，最好放在不同房間。照顧時先處理原本的、最後才處理新來的，用具分開，前後都要洗手。"] },
        { h: "這些狀況要看獸醫", ul: [
          "張嘴呼吸、有呼吸聲，或嘴巴、鼻子冒泡泡。",
          "吃完吐出來，而且不只一次。",
          "蛻皮後，眼睛上的舊皮一直沒脫掉。",
          "身上有傷口、腫起來，或蟎一直除不掉。"
        ], n: "請找有看爬蟲的動物醫院（特寵或異寵門診），也可以先用 LINE 問我們。" }
      ]
    }
  ],

  en: [
    {
      t: "Ball python basics: enclosure, temperature and humidity",
      d: "What to prepare before your first ball python.",
      blocks: [
        { h: "Get these ready first", p: ["Set up the enclosure two or three days before your snake arrives, and bring it home once the temperature and humidity are steady."], ul: [
          "An enclosure with a lid that locks. Ball pythons are good at squeezing through gaps.",
          "A heat mat or heat panel, always connected to a thermostat.",
          "A digital thermometer and a hygrometer.",
          "Two hides, one at the warm end and one at the cool end.",
          "A water bowl big enough for the snake to soak in, and hard to tip over.",
          "Substrate: aspen shavings, coconut husk or bark chips. Avoid pine, cedar and other scented wood."
        ] },
        { h: "Enclosure size", p: [
          "A young snake only needs an enclosure 40–60 cm long. A big, empty space can make it nervous and put it off food.",
          "An adult needs 90–120 cm. Females grow larger than males, so give them the bigger size. Keep one snake per enclosure; ball pythons do not need company."
        ] },
        { h: "Temperature", p: ["Ball pythons rely on their surroundings to control their body temperature, so the enclosure needs a warm end and a cool end. Let the snake choose."],
          spec: [["Warm end (surface)", "31–33 °C"], ["Cool end", "25–27 °C"], ["At night", "Not below 22 °C"]],
          ul: [
            "Always run the heating through a thermostat. Without one it can overheat and burn the snake.",
            "Put the thermometer probe on the floor where the snake lies, not in the air.",
            "In summer, a room without air conditioning often goes above 32 °C. Turn the heating down or off; above 35 °C inside the enclosure is dangerous.",
            "During a cold snap, check that the warm end still reaches its temperature."
          ] },
        { h: "Humidity", p: ["Keep it at 50–60% most of the time. Before a shed the eyes turn cloudy and the colors look dull; raise it to 65–70% then, so the skin comes off in one piece."], ul: [
          "A larger water bowl keeps humidity steadier.",
          "Add a humid hide with damp, wrung-out sphagnum moss inside.",
          "Do not keep the substrate wet all the time. Damp, stuffy conditions for long periods can cause skin and respiratory infections."
        ] },
        { h: "Hides and water", p: [
          "A hide should be snug: a snake feels safest when its body touches the sides as it coils up. With one at each end, it never has to choose between hiding and the right temperature.",
          "Change the water daily and scrub the bowl when it gets dirty. If the snake keeps soaking, it may be too warm or have mites, so check."
        ] },
        { h: "Feeding", p: ["Feed frozen rodents. Thaw them fully and warm them in warm water until they feel warm to the touch; do not use a microwave. The prey should be about as wide as the thickest part of the snake’s body."],
          spec: [["Young (under 500 g)", "Every 5–7 days"], ["500–1,500 g", "Every 7–10 days"], ["Adult (over 1,500 g)", "Every 10–14 days"]] },
        { link: ["#supplies", "Find enclosures, hides, heating and thermostats in our supplies."] }
      ]
    },
    {
      t: "Reading morph names: Banana, Pied, Clown",
      d: "How common morphs look and how they are inherited.",
      blocks: [
        { p: ["A ball python’s name usually lists the genes you can see on it. A “Banana Pied” shows both Banana and Pied; one with no morph genes is called a Normal."] },
        { h: "Three ways genes are inherited", p: ["Genes pass to the next generation in roughly three ways:"], ul: [
          "Recessive: the snake needs one copy from each parent to show it, as with Pied, Clown and Albino. A snake with only one copy looks normal and is called “het”.",
          "Incomplete dominant (often called co-dominant): one copy is enough to show, as with Banana, Pastel and Mojave. Two copies make a more striking “Super” form, such as Super Banana.",
          "Dominant: one copy is enough to show, and two copies look the same, as with Pinstripe."
        ] },
        { h: "Banana", p: [
          "Incomplete dominant. Young Bananas have a pale lavender base with yellow pattern, and small black spots slowly appear as they grow. That is how Bananas look, not a sign of illness.",
          "Banana males come in two kinds: one sires Banana babies that are mostly male, the other mostly female. They are called male makers and female makers. If you plan to breed, ask which one you are buying."
        ] },
        { h: "Pied (Piebald)", p: [
          "Recessive. Large patches of white with no pattern. The amount of white varies a lot, from a little to almost all white, and more white usually means a higher price.",
          "It needs two copies to show. A snake with one copy (het Pied) looks like a normal ball python but can pass Pied on."
        ] },
        { h: "Clown", p: [
          "Recessive. Reduced pattern, often a wide stripe down the back, a teardrop-shaped mark on the head, and golden or brown coloring.",
          "Like Pied, it needs two copies to show; a snake with one copy looks normal."
        ] },
        { h: "“Het” and “66% het”", p: [
          "“Het” in a name means the snake carries one copy of a recessive gene that you cannot see. A “Banana het Pied” shows Banana and carries one copy of Pied. “100% het” means the parents make it certain.",
          "“66% het” and “50% het” are odds: the pairing gives it that chance of carrying the gene, but it is not proven. The only way to prove it is to breed the snake once it grows up and see whether the babies show the gene."
        ] },
        { h: "What a pairing produces", p: ["A few common examples:"],
          spec: [
            ["Banana × Normal", "Half Banana, half Normal"],
            ["Banana × Banana", "1/4 Super Banana, 1/2 Banana, 1/4 Normal"],
            ["Pied × Normal", "All het Pied; they all look Normal"],
            ["het Pied × het Pied", "1/4 Pied; the normal-looking ones are 66% possible het"],
            ["Pied × het Pied", "Half Pied, half het Pied"]
          ],
          n: "These ratios are odds. A single clutch will not always match them exactly." },
        { link: ["#arrivals", "See how these morphs look in our animals"] }
      ]
    },
    {
      t: "The first week after your animal arrives",
      d: "Let it settle in quietly before the first feeding.",
      blocks: [
        { h: "Before it arrives", ul: [
          "Set up the enclosure and switch on the heating two or three days early, and check that the temperature and humidity are steady.",
          "Put the enclosure somewhere quiet with little foot traffic, away from air-conditioner drafts and direct sun.",
          "Ask us on LINE what it eats here, what size prey and how often. Sticking to its routine makes the change easier."
        ] },
        { h: "Arrival day", ul: [
          "Open the box as soon as it arrives and check the snake: alert, clear eyes, quiet breathing, no bubbles around the mouth.",
          "Look around the eyes, under the chin and over the body for tiny moving black or red dots. Those may be mites.",
          "If anything looks wrong, take photos or a video first, then contact us under the live arrival guarantee in How to buy.",
          "Put it straight into the prepared enclosure with fresh water, then leave it alone."
        ], link: ["#buy", "See the live arrival guarantee in How to buy"] },
        { h: "The first week", ul: [
          "Do not handle it for about a week while it gets used to its new home.",
          "Do not feed it yet; give it time to settle.",
          "Check the temperature and water once a day, and otherwise leave it be.",
          "Hiding all the time is normal."
        ] },
        { h: "The first meal", p: [
          "Feed after about a week, in the evening. Thaw a frozen rodent fully and warm it until it feels warm to the touch, then hold it with tongs and move it gently in front of the snake.",
          "If it does not eat, do not keep trying. Remove the prey and try again in 5–7 days. Do not handle the snake for two days after a meal, or it may bring the food back up."
        ] },
        { h: "If it will not eat", p: [
          "Ball pythons often refuse food after a move, so a few missed meals are no cause for worry. Check the temperature and humidity, make sure it has enough hides, and that the enclosure is not somewhere noisy.",
          "Weigh it once a week. If its weight holds, keep watching. If it drops quickly, or a young snake has refused food for three or four weeks, ask us on LINE."
        ] },
        { h: "If you keep other reptiles", p: ["Quarantine the new animal for at least 30 days, ideally 60–90, in a separate room if you can. Look after your other animals first and the new one last, use separate tools, and wash your hands before and after."] },
        { h: "See a vet if you notice", ul: [
          "Open-mouth breathing, wheezing, or bubbles from the mouth or nose.",
          "Bringing up food more than once.",
          "Old skin still stuck over the eyes after a shed.",
          "Wounds, swelling, or mites that will not go away."
        ], n: "Find a vet who treats reptiles (an exotic animal clinic). You can also ask us on LINE first." }
      ]
    }
  ],

  ja: [
    {
      t: "ボールパイソン飼育の基本：ケージ・温度・湿度",
      d: "初めてお迎えする前に準備するもの。",
      blocks: [
        { h: "まず用意するもの", p: ["お迎えの2〜3日前にはケージを組み立て、温度と湿度が安定してから迎えましょう。"], ul: [
          "ケージ：ふたがしっかり閉まるもの。ボールパイソンはすき間から抜け出すのが得意です。",
          "パネルヒーターなどの保温器具。必ずサーモスタットにつなぎます。",
          "デジタル温度計と湿度計。",
          "シェルター2つ：温かい側と涼しい側に1つずつ。",
          "水入れ：全身が浸かれる大きさで、ひっくり返りにくいもの。",
          "床材：アスペンチップ、ヤシガラ、バークチップなど。松やシダーなど香りの強い木材は使わないでください。"
        ] },
        { h: "ケージの大きさ", p: [
          "幼体は長さ40〜60cmのケージで十分です。広すぎるとかえって落ち着かず、餌を食べなくなることがあります。",
          "成体は長さ90〜120cm。メスはオスより大きくなるので、できるだけ大きめにしましょう。1つのケージに1匹で飼育してください。ボールパイソンに同居相手は必要ありません。"
        ] },
        { h: "温度", p: ["ボールパイソンは周りの温度で体温を調整するため、ケージの中に温かい側と涼しい側を作り、ヘビが自分で選べるようにします。"],
          spec: [["温かい側（床面）", "31〜33℃"], ["涼しい側", "25〜27℃"], ["夜間", "22℃を下回らないように"]],
          ul: [
            "保温器具は必ずサーモスタットで管理してください。ないと熱くなりすぎて、やけどの原因になります。",
            "温度計のセンサーは空中ではなく、ヘビがいる床面に置いて測ります。",
            "夏、エアコンのない部屋は32℃を超えることがよくあります。保温を弱めるか切ってください。ケージ内が35℃を超えると危険です。",
            "寒波のときは、温かい側がきちんとその温度まで上がっているか確認しましょう。"
          ] },
        { h: "湿度", p: ["普段は50〜60%。脱皮前は目が白く濁り、体の色がくすみます。このときは65〜70%に上げると、皮が一度できれいにむけやすくなります。"], ul: [
          "水入れを大きめにすると湿度が安定します。",
          "固く絞った湿らせた水苔を入れたウェットシェルターを置きます。",
          "床材をいつも湿らせた状態にはしないでください。蒸れた状態が続くと、皮膚炎や呼吸器の感染症の原因になります。"
        ] },
        { h: "シェルターと水", p: [
          "シェルターはぴったりサイズが一番です。とぐろを巻いたときに体が壁に触れるくらいが、ヘビにとって落ち着きます。両側に1つずつ置けば、隠れるために暑すぎる場所や寒すぎる場所にいる必要がなくなります。",
          "水は毎日交換し、汚れたら水入れを洗います。ずっと水に浸かっているときは、暑すぎるかダニがついている可能性があるので確認してください。"
        ] },
        { h: "給餌", p: ["冷凍マウスを完全に解凍し、ぬるま湯で人肌くらいに温めてから与えます。電子レンジは使わないでください。餌の大きさは、ヘビの胴の一番太いところと同じくらいの幅が目安です。"],
          spec: [["幼体（500g未満）", "5〜7日に1回"], ["500〜1,500g", "7〜10日に1回"], ["成体（1,500g以上）", "10〜14日に1回"]] },
        { link: ["#supplies", "ケージ、シェルター、保温・温度管理用品は「飼育用品」でご覧いただけます。"] }
      ]
    },
    {
      t: "モルフ名の読み方：バナナ・パイド・クラウン",
      d: "代表的なモルフの見た目と遺伝のしくみ。",
      blocks: [
        { p: ["ボールパイソンの名前は、たいてい見た目に出ている遺伝子を表しています。「バナナパイド（Banana Pied）」ならバナナとパイドの両方が出ている個体で、どの遺伝子も持っていない個体はノーマルと呼ばれます。"] },
        { h: "3つの遺伝のしかた", p: ["遺伝子が次の世代に伝わるしくみは、大きく3つに分かれます。"], ul: [
          "劣性：両親から1つずつ受け継いで初めて見た目に出ます。パイド、クラウン、アルビノなど。1つだけ持つ個体は見た目がノーマルで、「ヘテロ」と呼ばれます。",
          "共優性（不完全優性）：1つ持てば見た目に出ます。バナナ、パステル、モハベなど。2つ持つと特徴がより強い「スーパー体」になります。例：スーパーバナナ。",
          "優性：1つ持てば見た目に出て、2つ持っても見た目は同じです。ピンストライプなど。"
        ] },
        { h: "バナナ（Banana）", p: [
          "共優性。幼体は淡いラベンダー色の地に黄色の模様で、成長するにつれて黒い小さな斑点が少しずつ出てきます。これはバナナ本来の特徴で、病気ではありません。",
          "バナナのオスには2つのタイプがあります。生まれるバナナの子がほとんどオスになるタイプと、ほとんどメスになるタイプで、メールメーカー、フィーメールメーカーと呼ばれます。繁殖に使う場合は、どちらのタイプか確認しましょう。"
        ] },
        { h: "パイド（Pied）", p: [
          "劣性。体に模様のない大きな白い部分があります。白の量は個体によって大きく違い、少しだけのものからほぼ真っ白なものまでいます。白が多いほど価格は高くなる傾向があります。",
          "見た目に出るには2つ必要です。1つだけ持つ個体（パイドのヘテロ）は普通のボールパイソンに見えますが、パイドを次の世代に伝えられます。"
        ] },
        { h: "クラウン（Clown）", p: [
          "劣性。模様が減り、背中に太い1本線が入ることが多く、頭には涙のしずくのような模様があります。色は金色や茶色寄りです。",
          "パイドと同じく見た目に出るには2つ必要で、1つだけ持つ個体はノーマルに見えます。"
        ] },
        { h: "「ヘテロ」と「66%ヘテロ」", p: [
          "名前の「het」（ヘテロ）は、見た目に出ない劣性遺伝子を1つ持っているという意味です。「Banana het Pied」なら、バナナが見た目に出ていて、パイドを1つ持っています。「100% het」は、両親の組み合わせから確実に持っているとわかっている個体です。",
          "「66% het」「50% het」は確率です。両親の組み合わせからその可能性がありますが、まだ確認されていません。確かめるには、成長してから繁殖させ、子に出るかどうかを見るしかありません。"
        ] },
        { h: "組み合わせで生まれる子", p: ["よくある例をいくつか紹介します。"],
          spec: [
            ["バナナ × ノーマル", "半分がバナナ、半分がノーマル"],
            ["バナナ × バナナ", "1/4 スーパーバナナ、1/2 バナナ、1/4 ノーマル"],
            ["パイド × ノーマル", "すべてパイドのヘテロ（見た目はすべてノーマル）"],
            ["het パイド × het パイド", "1/4 パイド。ノーマルに見える子は66%の確率でヘテロ"],
            ["パイド × het パイド", "半分がパイド、半分がパイドのヘテロ"]
          ],
          n: "比率はあくまで確率です。1回の産卵で必ずこの比率になるとは限りません。" },
        { link: ["#arrivals", "入荷個体で実際の見た目を見る"] }
      ]
    },
    {
      t: "お迎え後1週間の過ごし方",
      d: "まずは落ち着かせてから、給餌を始めましょう。",
      blocks: [
        { h: "お迎えの前に", ul: [
          "2〜3日前にはケージを組み立てて保温を始め、温度と湿度が安定しているか確認します。",
          "ケージは人の出入りが少ない静かな場所に置き、エアコンの風や直射日光が当たらないようにします。",
          "当店で何を、どのくらいの大きさで、どのくらいの間隔で食べていたか、LINEでお気軽にお聞きください。同じやり方で続けると慣れやすくなります。"
        ] },
        { h: "到着した日", ul: [
          "届いたらすぐに箱を開けて様子を確認します。元気があるか、目が澄んでいるか、呼吸が静かで口に泡がないか。",
          "目のまわり、あごの下、体に、動く小さな黒や赤の点がないか見てください。ダニの可能性があります。",
          "気になることがあれば、まず写真や動画を撮り、ご購入ガイドの到着保証に沿ってご連絡ください。",
          "準備したケージにそのまま入れて水を用意したら、あとはそっとしておきます。"
        ], link: ["#buy", "ご購入ガイドの到着保証を見る"] },
        { h: "最初の1週間", ul: [
          "新しい環境に慣れるまで、1週間ほどはハンドリングを控えます。",
          "餌もまだ与えず、落ち着く時間をあげましょう。",
          "温度と水は1日1回確認し、それ以外はなるべく触らないようにします。",
          "ずっとシェルターに隠れていても、それは普通のことです。"
        ] },
        { h: "初めての給餌", p: [
          "1週間ほどたってから、夕方か夜に与えます。冷凍マウスは完全に解凍して人肌くらいに温め、ピンセットでつまんでヘビの前でゆっくり動かします。",
          "食べなくても何度も試さず、餌を取り出して5〜7日後にもう一度試します。食べたあと2日間は、吐き戻しを防ぐためハンドリングを控えてください。"
        ] },
        { h: "食べないときは", p: [
          "ボールパイソンは環境が変わると餌を食べないことがよくあります。数回食べなくても心配いりません。温度と湿度、シェルターの数、ケージが騒がしい場所にないかを確認してください。",
          "週に1回体重を量ります。体重が大きく減っていなければ様子を見ましょう。急に減っている、または幼体が3〜4週間続けて食べない場合は、LINEでご相談ください。"
        ] },
        { h: "ほかの爬虫類も飼っている場合", p: ["新しい個体は少なくとも30日、できれば60〜90日、できるだけ別の部屋で隔離してください。お世話は元からいる個体を先に、新しい個体を最後にし、道具は分けて、前後に手を洗いましょう。"] },
        { h: "こんなときは動物病院へ", ul: [
          "口を開けて呼吸する、呼吸音がする、口や鼻から泡が出る。",
          "食べたあとに吐き戻すことが2回以上ある。",
          "脱皮のあと、目の上に古い皮が残ったまま。",
          "傷や腫れがある、ダニがなかなかいなくならない。"
        ], n: "爬虫類を診られる動物病院（エキゾチックアニマル診療）を探してください。先にLINEでご相談いただいても大丈夫です。" }
      ]
    }
  ]
};
