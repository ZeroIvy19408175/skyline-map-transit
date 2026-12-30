/** Private Chikose station signage, independent of raw CSL route/station identity.
 * Reference forms are established toponyms or the user's earlier board spelling;
 * localized/inferred forms are proposed signage, not claims about real stations.
 * Final script uses Japanese modern kanji (新字体) where available.
 */
export type HanziBasis='reference'|'localized'|'inferred';
const reference=`Admiralty|金鐘
Admiralty Station|金鐘
Akasaka|赤坂
Akasaka-Hommachi|赤坂本町
Atsugi|厚木
Banghwa|傍花
Bashamichi|馬車道
Beomil|凡一
Chofu|調布
Den-en-chofu|田園調布
Ebisu|恵比寿
Funabashi|船橋
Ganseok|間石
Gayang|加陽
Goduk Station|高徳
Gunza|君子
Hadano|秦野
Hanzomon|半蔵門
Harajuku|原宿
Hayang|河陽
Higashi-Shinchikose Station|東新千歳
Higashi-Yongin|東竜仁
Hokuso|北総
Hon-Atsugi|本厚木
Hongik Univ.|弘益大学
Hongik Univ. Station|弘益大学
Hwagok|禾谷
Ikebukuro|池袋
Inaricho|稲荷町
Incheon|仁川
Incheon Depot|仁川車両基地
Kamata|蒲田
Kanagawa|神奈川
Kanagawa-Shimmachi|神奈川新町
Kanawaga-Shimmachi|神奈川新町
Kashiwa|柏
Kawagoe|川越
Kawasaki|川崎
Kazusa-Ichinomiya|上総一ノ宮
Kiba|木場
Kichijoji|吉祥寺
Kita-Matsudo|北松戸
Kita-Shinagawa|北品川
Kokubinji|国分寺
Kokubunji|国分寺
Kokuritsu-Kyokijo|国立競技場
Minami-Chofu|南調布
Minami-Yongsan|南竜山
Minimi-Shinjuku|南新宿
Mito|水戸
Mong Kok|旺角
Motomachi|元町
Nagatacho|永田町
Nanba|難波
Nihon-Odori|日本大通り
Nippori|日暮里
Nishi-Chofu|西調布
Nishi-Funabashi|西船橋
Nishi-Nippori|西日暮里
Nishi-Shinjuku|西新宿
Nishi-Yurakucho|西有楽町
Northpoint Sation|北角
Novorito|登戸
OOmiya|大宮
Odawara|小田原
Ofjna|大船
Ofuna|大船
Oimachi|大井町
Omotesando|表参道
Oshiage|押上
Panam|板岩
Saitama Station|埼玉
Sangonomiya|珊瑚宮
Sasuke|佐助
SeoYongin|西竜仁
Seoyongin|西竜仁
Sheung Wan|上環
Shiba-Koen|芝公園
Shibusawa|渋沢
Shibuya|渋谷
Shimbashi|新橋
Shimo-Kitajawa|下北沢
Shin-Banghwa|新傍花
Shin-Chuo|新中央
Shin-Kanagawa|新神奈川
Shin-Kawagoe|新川越
Shin-Maruko|新丸子
Shin-Matsuda|新松田
Shin-Matsudo|新松戸
Shin-Okubo|新大久保
Shin-Yokohama|新横浜
Shin-Yongsan|新竜山
Shin-kiba|新木場
Shinagawa|品川
Shinchikose|新千歳
Shindorim|新道林
Shinjuku|新宿
Shinjuku (Yamanote Line)|新宿（山手線）
Shinjuku Home 1~2|新宿1・2番線
Shirokanedai|白金台
Shonan-Dai|湘南台
Sinseoldong|新設洞
Star Ferry|天星碼頭
Star Ferry Station|天星碼頭
Star Ferry T1|天星碼頭一号
Star Ferry T2|天星碼頭二号
Star Ferry T3|天星碼頭三号
Suin|水仁
Sumiyoshi|住吉
Takashima|高島
Tamararien|多磨霊園
Tenjin-Minami|天神南
Tokushima|徳島
Toride|取手
Toyocho|東陽町
Toyohashi|豊橋
Tsim Tsa Tsui|尖沙咀
Tsuchiura|土浦
Tsukuba|筑波
Tsunashima|綱島
Tsurumi|鶴見
Wan Chai|湾仔
YRP Nobi|YRP野比
Yongin|竜仁
Yongin north depot|竜仁北車両基地
Yongsan|竜山
Yoyogi|代々木
rOmotesando|表参道
sasuke|佐助
yoyogi-uehara|代々木上原`;
const localized=`67 Broadway St. Shuttle Station|百老匯街67号接駁
67 Broadway St. Station|百老匯街67号
67 Broadway st. Station|百老匯街67号
Anchor Memorial|錨記念広場
Applegate|林檎門
BTX|BTX中心
Birdsong Park Depot|鳥鳴公園車両基地
Birdsong Park National Industrial Complex Station|鳥鳴工業邨
Birdsong Park Shuttle Staion|鳥鳴公園接駁
CFG Center|CFG中心
Central Park East Gate Station|中央公園東門
Central Park Station|中央公園
Central Station|中央
Charter Hills|憲章山
Concord|協和
Concord (Express Train)|協和（快車）
Congress&MLK|国会・馬丁路徳金
Diana|月神
Eden|伊甸
Empire|帝国
Far Rockaway|遠石湾
Florence Sq. Station|翡冷翠広場
Lafayette Sq. Shuttle Station|拉斐特広場接駁
Lafayette Sq. Station|拉斐特広場
Las Palma|棕櫚湾
New Central|新中央区
Omon Hills|大門山
Outside Connection|域外連絡
People's Pot|衆楽
Poplar Heights|白楊台
Prospect Park|展望公園
Shinagawa Landside|品川陸側
Shops The Anchor|錨商場
Takanawa Gateway|高輪門戸
Terminal 1|一号航站楼
Terminal 2|二号航站楼
Terry Cooper|泰利庫珀
VHS Medical Center|VHS医療中心
Washington|華盛頓
Washington (Chuo Line)|華盛頓（中央線）`;
// Ambiguous romanizations (Sanden, Soju, Natsu, Sakura, etc.) and coined
// Sino-Korean readings are proposed city signage, not identified real-world places.
const inferred=`Arasaka|荒坂
Chou-Rinkai|中央臨海
Chuo-Rinkai|中央臨海
DOkushiima Centr|徳島中央
Hwabang|花坊
Hokucho|北町
Kitakoen|北公園
Kazusa-Ninomiya|上総二宮
Kukoshijo(Gonghangsijang)|空港市場
Kumhee Station|金熙
Kumhee Station (Express Train)|金熙（快車）
Magoknaru|麻谷渡
Mitsukaishi|三石
Yongenjaya|四軒茶屋
Magome|馬込
Matsudo|松戸
Natsu|夏
Nishitakashimaradai|西高島平
Omon|大門
Panseok|盤石
Saenaeup Station|新邑
Saitamabashi|埼玉橋
Sakura|佐倉
Sanden|三田
Sanjubashimae(Marunouchi)|三重橋前（丸ノ内）
Sapgok|挿谷
SeoGot Depopt|西串車両基地
Seochang Jungang Depot|西昌中央車両基地
Shirokobashi|白子橋
Soju|蘇州
Tanakawa Gateway|田川門
pungwang|風光`;
const byName=new Map<string,{hanzi:string;basis:HanziBasis}>();
const normalize=(n:string)=>n.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
for(const [basis,table] of [['reference',reference],['localized',localized],['inferred',inferred]] as const)for(const row of table.split('\n')){const [name,hanzi]=row.split('|');if(!byName.has(normalize(name)))byName.set(normalize(name),{hanzi,basis});}
export function stationHanziEntry(name:string){return byName.get(normalize(name));}
export function stationHanzi(name:string){return stationHanziEntry(name)?.hanzi??name;}
export function allStationHanzi(){return new Map(byName);}
