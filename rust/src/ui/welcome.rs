use bevy::prelude::*;

/// Set up the welcome screen UI
pub fn setup_welcome_screen(commands: &mut Commands) {
    // Root UI node
    commands.spawn((
        Node {
            width: Val::Percent(100.0),
            height: Val::Percent(100.0),
            flex_direction: FlexDirection::Column,
            align_items: AlignItems::Center,
            justify_content: JustifyContent::Center,
            row_gap: Val::Px(20.0),
            ..default()
        },
        BackgroundColor(Color::NONE),
        Name::new("WelcomeScreen"),
    ))
    .with_children(|parent| {
        // Title
        parent.spawn((
            Text::new("BLASTEROIDS"),
            TextFont {
                font_size: 72.0,
                ..default()
            },
            TextColor(Color::srgb(1.0, 0.84, 0.0)),
            Name::new("TitleText"),
        ));

        // Subtitle
        parent.spawn((
            Text::new("Press SPACE or ENTER to start"),
            TextFont {
                font_size: 28.0,
                ..default()
            },
            TextColor(Color::srgb(0.7, 0.7, 1.0)),
            Name::new("StartText"),
        ));

        // Controls hint
        parent.spawn((
            Text::new("Arrow Keys / WASD — Move  |  Space — Shoot  |  P/Esc — Pause"),
            TextFont {
                font_size: 18.0,
                ..default()
            },
            TextColor(Color::srgb(0.5, 0.5, 0.7)),
            Name::new("ControlsText"),
        ));
    });
}
