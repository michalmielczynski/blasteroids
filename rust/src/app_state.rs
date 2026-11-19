use bevy::prelude::*;

/// Top-level application states
#[derive(States, Debug, Clone, Copy, Default, Eq, PartialEq, Hash)]
pub enum AppState {
    #[default]
    Welcome,
    Playing,
    Paused,
    GameOver,
}
