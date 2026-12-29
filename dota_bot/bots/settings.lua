-- Настройки бота. Менять поведение проще всего здесь.
local S = {}

-- Герой, которым управляет наш код. Остальные боты играют на стандартном ИИ Valve.
S.Hero = "npc_dota_hero_sniper"
S.HeroLane = LANE_MID

-- Союзники, если их места занимают боты.
S.Allies = {
	"npc_dota_hero_crystal_maiden", "npc_dota_hero_axe", "npc_dota_hero_lion",
	"npc_dota_hero_juggernaut", "npc_dota_hero_lich", "npc_dota_hero_viper",
	"npc_dota_hero_witch_doctor", "npc_dota_hero_dragon_knight",
	"npc_dota_hero_vengefulspirit", "npc_dota_hero_skeleton_king",
	"npc_dota_hero_jakiro", "npc_dota_hero_bristleback",
}

-- Отступление (доли от полного здоровья).
S.RetreatHealth = 0.28    -- ниже этого уходим на базу
S.ReturnHealth  = 0.85    -- вылечились до этого уровня, возвращаемся
S.OutnumberedHealth = 0.6 -- уходим, если врагов больше на двух и здоровья меньше

-- Линия.
S.UseBrain = true          -- добивает обученная сеть; false: простые правила
S.UseDuelBrain = true      -- движением на миде управляет вторая сеть; false: правила
S.DenyCreeps = true
S.HarassHeroes = true
S.LaningEndTime = 10 * 60 -- после этого решают стандартные режимы: пуш, драка, фарм

-- Прокачка. Очередь по порядку, таланты берутся сами, как только доступны.
S.Skills = {
	"sniper_headshot", "sniper_shrapnel", "sniper_shrapnel", "sniper_take_aim", "sniper_shrapnel",
	"sniper_assassinate", "sniper_shrapnel", "sniper_headshot", "sniper_headshot", "sniper_headshot",
	"sniper_assassinate", "sniper_take_aim", "sniper_take_aim", "sniper_take_aim", "sniper_assassinate",
}

-- Предметы по порядку. Части и рецепты бот узнаёт у самой игры.
S.Items = {
	"item_tango", "item_flask", "item_branches", "item_branches",
	"item_wraith_band", "item_boots", "item_magic_wand", "item_power_treads",
	"item_dragon_lance", "item_maelstrom", "item_hurricane_pike",
	"item_black_king_bar", "item_greater_crit", "item_mjollnir", "item_satanic",
}

-- Что продать и после какого предмета, чтобы освободить место.
S.Sell = {
	{ item = "item_wraith_band", after = "item_black_king_bar" },
	{ item = "item_magic_wand", after = "item_greater_crit" },
}

return S
