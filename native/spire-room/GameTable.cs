using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text.Json;
using Godot;
using MegaCrit.Sts2.Core.Combat;
using MegaCrit.Sts2.Core.Entities.Cards;
using MegaCrit.Sts2.Core.Entities.Creatures;
using MegaCrit.Sts2.Core.Entities.Players;
using MegaCrit.Sts2.Core.Map;
using MegaCrit.Sts2.Core.Multiplayer.Game;
using MegaCrit.Sts2.Core.Nodes;
using MegaCrit.Sts2.Core.Nodes.Cards.Holders;
using MegaCrit.Sts2.Core.Nodes.Combat;
using MegaCrit.Sts2.Core.Nodes.CommonUi;
using MegaCrit.Sts2.Core.Nodes.Events;
using MegaCrit.Sts2.Core.Nodes.Ftue;
using MegaCrit.Sts2.Core.Nodes.GodotExtensions;
using MegaCrit.Sts2.Core.Nodes.RestSite;
using MegaCrit.Sts2.Core.Nodes.Rewards;
using MegaCrit.Sts2.Core.Nodes.Rooms;
using MegaCrit.Sts2.Core.Nodes.Screens;
using MegaCrit.Sts2.Core.Nodes.Screens.CardSelection;
using MegaCrit.Sts2.Core.Nodes.Screens.CharacterSelect;
using MegaCrit.Sts2.Core.Nodes.Screens.MainMenu;
using MegaCrit.Sts2.Core.Nodes.Screens.Map;
using MegaCrit.Sts2.Core.Nodes.Screens.Overlays;
using MegaCrit.Sts2.Core.Runs;
using MegaCrit.Sts2.Core.Saves;

namespace DaFeiYuSpire;

internal sealed class GameTable
{
    internal sealed record Choice(string Label, Func<bool> Apply);
    internal sealed record Board(string BoardId, string Mode, string Seat, string Phase,
        string? Character, int? Floor, int? Act, int? Round, int? Hp, int? MaxHp,
        int? ProfileId, bool SoloProfileSelected, int? Gold, object? Relics, object? Deck, object? State, object[] Actions);

    internal readonly Dictionary<string,Choice> Options = new();
    internal string Seat = "observer";
    private string mode = "menu", phase = "loading";
    private int? profile;
    private bool soloProfileSelected;
    private int runInstance;
    private int? floor, act, round, hp, maxHp, gold;
    private string? character;
    private object? relics, deck, state;
    private static readonly Guid instance = Guid.NewGuid();
    internal Board Describe()
    {
        var actions = Options.Select(x => (object)new {id=x.Key, label=x.Value.Label}).ToArray();
        var board = new Board("", mode, Seat, phase, character, floor, act, round, hp, maxHp, profile, soloProfileSelected, gold, relics, deck, state, actions);
        var hash = SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new {instance,profile,runInstance,board}, TableLink.Json));
        return board with { BoardId = Convert.ToHexString(hash, 0, 12) };
    }

    private static IEnumerable<T> Visible<T>(Node root) where T : Control
    {
        foreach (Node child in root.GetChildren()) {
            if (child is CanvasItem item && !item.IsVisibleInTree()) continue;
            if (child is T match) yield return match;
            foreach (var nested in Visible<T>(child)) yield return nested;
        }
    }
    private void Click(string id, string label, NClickableControl? button)
    {
        if (button == null || !button.IsEnabled || !button.IsVisibleInTree()) return;
        Options[id] = new(label, () => {button.ForceClick(); return true;});
    }
    private void ClickEach<T>(Node root, Func<T,string> label) where T : NClickableControl
    {
        foreach (var button in Visible<T>(root))
            Click(typeof(T).Name + ":" + button.GetInstanceId(), label(button), button);
    }
    internal static GameTable Read(int boundProfile)
    {
        var t = new GameTable();
        var game = NGame.Instance;
        var saves = SaveManager.Instance;
        if (game == null || saves == null || !saves.IsProfileInitialized) return t;
        t.profile = saves.CurrentProfileId;
        var run = RunManager.Instance;
        var running = run.IsInProgress ? run.DebugOnlyGetState() : null;
        var solo = running == null || (run.NetService.Type == NetGameType.Singleplayer && running.Players.Count == 1);
        t.mode = running == null ? "menu" : solo ? "solo" : "multiplayer";
        t.soloProfileSelected=t.profile==boundProfile;
        var menu=game.MainMenu;
        var submenu=running==null && menu?.SubmenuStack?.SubmenusOpen==true ? menu.SubmenuStack.Peek():null;
        var soloMenu=menu?.IsVisibleInTree()==true && (submenu==null || submenu is NSingleplayerSubmenu ||
            submenu is NCharacterSelectScreen pick && pick.Lobby?.NetService.Type==NetGameType.Singleplayer);
        if (t.soloProfileSelected && solo && (running!=null || soloMenu)) t.Seat = "local";
        var hero = running?.Players.FirstOrDefault(x => solo || x.NetId == run.NetService.NetId);
        if (running != null && hero != null) {
            t.runInstance=RuntimeHelpers.GetHashCode(running);
            t.character=hero.Character.Title.GetFormattedText();
            t.hp=hero.Creature.CurrentHp; t.maxHp=hero.Creature.MaxHp;
            t.floor=running.TotalFloor; t.act=running.CurrentActIndex+1;
            t.gold=hero.Gold;
            t.relics=hero.Relics.Select(relic=>new {id=relic.Id.ToString(),name=relic.Title.GetFormattedText()}).ToArray();
            t.deck=new {total=hero.Deck.Cards.Count,cards=hero.Deck.Cards.GroupBy(c=>new {id=c.Id.ToString(),name=c.Title,upgrade=c.CurrentUpgradeLevel})
                .OrderBy(g=>g.Key.id,StringComparer.Ordinal).ThenBy(g=>g.Key.upgrade)
                .Select(g=>new {g.Key.id,g.Key.name,g.Key.upgrade,count=g.Count()}).ToArray()};
        }
        if (NModalContainer.Instance?.OpenModal is {} modal) {
            t.phase="modal"; t.state=new {screen=modal.GetType().Name};
            if (modal is NFtue tutorial) t.ClickEach<NFtueConfirmButton>(tutorial,_ => "继续教程");
        } else if (running == null) {
            if (menu?.IsVisibleInTree()==true) t.Menu(menu,submenu,saves.HasRunSave);
        } else if (NOverlayStack.Instance?.Peek() is Control overlay) {
            t.Overlay(overlay);
        } else if (NMapScreen.Instance is {IsOpen:true} map && map.IsVisibleInTree()) {
            t.phase="map";
            if (map.IsTravelEnabled && !map.IsTraveling)
                foreach (var point in Visible<NMapPoint>(map).Where(p=>p.State==MapPointState.Travelable)) {
                    var at=point.Point.coord;
                    t.Click($"map:{at.col},{at.row}", $"前往 {point.Point.PointType}（{at.col}, {at.row}）", point);
                }
        } else if (CombatManager.Instance.IsInProgress && hero?.PlayerCombatState != null) {
            t.Combat(hero);
        } else if (NRun.Instance is {} scene) {
            t.phase=running.CurrentRoom?.GetType().Name ?? "transition";
            foreach (var button in Visible<NEventOptionButton>(scene).Where(b=>!b.Option.IsLocked))
                t.Click("event:"+button.GetInstanceId(),button.Option.Title.GetFormattedText()+" "+button.Option.Description.GetFormattedText(),button);
            t.ClickEach<NRestSiteButton>(scene,b=>b.Option.Title.GetFormattedText());
            t.ClickEach<NProceedButton>(scene,b=>b.IsSkip?"跳过":"继续");
        }
        return t;
    }

    private void Menu(NMainMenu menu,NSubmenu? submenu,bool hasSave)
    {
        phase="menu";
        state=new {screen=submenu?.GetType().Name ?? "main",canContinue=hasSave};
        if (submenu==null) {
            if (hasSave) Click("continue","继续当前牌局",menu.GetNodeOrNull<NMainMenuTextButton>("MainMenuTextButtons/ContinueButton"));
            else Click("singleplayer","进入单人游戏",menu.GetNodeOrNull<NMainMenuTextButton>("MainMenuTextButtons/SingleplayerButton"));
        } else if (submenu is NSingleplayerSubmenu && !hasSave) {
            Click("standard","标准模式",submenu.GetNodeOrNull<NSubmenuButton>("StandardButton"));
        } else if (submenu is NCharacterSelectScreen pick && pick.Lobby?.NetService.Type==NetGameType.Singleplayer && !hasSave) {
            foreach (var button in Visible<NCharacterSelectButton>(pick).Where(b=>!b.IsLocked && !b.IsSelected && b.Character!=null))
                Click("character:"+button.Character.Id,button.Character.Title.GetFormattedText(),button);
            Click("embark","以当前已选角色出发",pick.GetNodeOrNull<NClickableControl>("ConfirmButton"));
        }
    }
    private void Overlay(Control overlay)
    {
        phase=overlay.GetType().Name;
        if (overlay is NRewardsScreen) {
            foreach (var button in Visible<NRewardButton>(overlay))
                if (button.Reward is {} reward) Click("reward:"+button.GetInstanceId(),reward.Description.GetFormattedText(),button);
            ClickEach<NProceedButton>(overlay,b=>b.IsSkip?"跳过":"继续");
        } else if (overlay is NCardRewardSelectionScreen) {
            // The reward screen subscribes to the holder's Pressed signal, not its child hitbox's Released.
            foreach (var holder in Visible<NCardHolder>(overlay)) {
                if (holder.CardModel is not {} card || !holder.Hitbox.IsEnabled || !holder.Hitbox.IsVisibleInTree() ||
                    !holder.HasConnections(NCardHolder.SignalName.Pressed)) continue;
                Options["reward-card:"+holder.GetInstanceId()] = new(card.Title+" "+card.GetDescriptionForPile(PileType.None,null),
                    ()=>holder.EmitSignal(NCardHolder.SignalName.Pressed,holder)==Error.Ok);
            }
            ClickEach<NCardRewardAlternativeButton>(overlay,b=>b.GetNodeOrNull<Label>("Label")?.Text ?? b.Name.ToString());
        }
    }

    private void Combat(Player hero)
    {
        var engine=CombatManager.Instance;
        var combat=engine.DebugOnlyGetState();
        if (combat == null || hero.PlayerCombatState is not {} playerCombat || CardPile.Get(PileType.Hand,hero) is not {} handPile) return;
        phase="combat"; round=combat.RoundNumber;
        var hand=handPile.Cards;
        var monsters=combat.Enemies.Where(e=>e.IsAlive).ToArray();
        state=new {
            energy=playerCombat.Energy, block=hero.Creature.Block, turn=combat.CurrentSide.ToString(),
            enemies=monsters.Select(e=>new {name=e.Name,hp=e.CurrentHp,maxHp=e.MaxHp,block=e.Block,
                intent=e.Monster?.NextMove?.Intents.Select(i=>{
                    var tip=i.GetHoverTip(combat.Allies,e);
                    return new {type=i.IntentType.ToString(),label=i.GetIntentLabel(combat.Allies,e)?.GetFormattedText(),tip.Title,tip.Description};
                }).ToArray()}).ToArray(),
            hand=hand.Select(c=>new {name=c.Title, cost=c.EnergyCost.CostsX?"X":c.EnergyCost.GetResolved().ToString(),
                text=c.GetDescriptionForPile(PileType.Hand,null),playable=c.CanPlay()}).ToArray()
        };
        if (combat.CurrentSide!=CombatSide.Player || engine.PlayerActionsDisabled || engine.IsPaused ||
            engine.EndingPlayerTurnPhaseOne || engine.EndingPlayerTurnPhaseTwo || RunManager.Instance.ActionExecutor.CurrentlyRunningAction != null ||
            NPlayerHand.Instance is not {IsInCardSelection:false,InCardPlay:false} visibleHand) return;
        for (var i=0;i<hand.Count;i++) {
            var card=hand[i];
            if (!card.CanPlay() || !visibleHand.ActiveHolders.Any(holder=>holder.IsVisibleInTree() && ReferenceEquals(holder.CardModel,card))) continue;
            var key=$"card:{i}:{RuntimeHelpers.GetHashCode(card)}";
            if (card.TargetType is TargetType.AnyEnemy or TargetType.AnyPlayer or TargetType.AnyAlly) {
                var candidates=card.TargetType==TargetType.AnyEnemy?monsters:combat.Allies.ToArray();
                foreach (var target in candidates.Where(c=>c.IsAlive && card.CanPlayTargeting(c))) {
                    Options[key+":"+target.CombatId]=new(card.Title+" → "+target.Name,()=>card.TryManualPlay(target));
                }
            } else {
                Options[key]=new(card.Title,()=>card.TryManualPlay(null));
            }
        }
        Click("end-turn","结束回合",NCombatRoom.Instance?.Ui.EndTurnButton);
    }
}
